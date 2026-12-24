import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)
const workflow = readFileSync(new URL('.github/workflows/build-desktop-release.yml', root), 'utf8')

test('a macOS release without hardware components stops before either Tauri build', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [name, command] of Object.entries({ uname: 'echo Darwin', yarn: 'echo "built $*"' })) {
    writeFileSync(join(dir, name), '#!/bin/bash\n' + command + '\n', { mode: 0o755 })
  }
  const env = { PATH: dir + ':/usr/bin:/bin', GITHUB_ACTIONS: 'true' }
  for (const name of ['PLAINAPP_HAL_PACKAGE', 'PLAINAPP_CAMERA_PROFILE', 'PLAINAPP_CAMERA_APP_PROFILE', 'APPLE_SIGNING_IDENTITY']) {
    const run = spawnSync('bash', ['build-desktop.sh'], { cwd: root, encoding: 'utf8', env })
    assert.doesNotMatch(run.stdout, /built tauri build/)
    assert.notEqual(run.status, 0)
    assert.ok(run.stderr.includes(name), run.stderr)
    env[name] = join(dir, 'PlainApp-Speaker.pkg')
  }
})

test('both signed images are checked for hardware before uploading artifacts', () => {
  const check = workflow.indexOf('python3 scripts/verify-macos-hardware.py')
  assert.ok(check > workflow.indexOf('hdiutil attach'))
  assert.ok(check < workflow.indexOf('uses: actions/upload-artifact'))
  for (const name of ['PLAINAPP_HAL_PACKAGE', 'PLAINAPP_CAMERA_PROFILE', 'PLAINAPP_CAMERA_APP_PROFILE']) {
    assert.ok(workflow.slice(0, workflow.indexOf('run: bash build-desktop.sh')).includes(name + '='))
  }
})

test('the release check rejects missing or replaced components and unexpected entitlements', { skip: process.platform !== 'darwin' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'hardware-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const app = join(dir, 'PlainApp.app')
  const resources = join(app, 'Contents/Resources')
  const id = 'com.ismartcoding.plain.desktop.camera'
  const camera = join(app, 'Contents/Library/SystemExtensions', id + '.systemextension')
  const env = {
    ...process.env, APPLE_TEAM_ID: 'TESTTEAM01', PLAINAPP_HAL_PACKAGE: join(dir, 'PlainApp-Speaker.pkg'),
    PLAINAPP_CAMERA_PROFILE: join(dir, 'camera.profile'), PLAINAPP_CAMERA_APP_PROFILE: join(dir, 'host.profile'),
  }
  const run = () => spawnSync('python3', ['scripts/verify-macos-hardware.py', app], { cwd: root, env, encoding: 'utf8' })
  mkdirSync(resources, { recursive: true })
  const names = ['PlainApp-Speaker.pkg', 'Uninstall-PlainApp-Speaker.pkg', 'PlainApp-Microphone.pkg', 'Uninstall-PlainApp-Microphone.pkg']
  for (const name of names) {
    writeFileSync(join(dir, name), name)
    assert.match(run().stderr, new RegExp('Missing or changed hardware component: .*' + name))
    writeFileSync(join(resources, name), name)
  }
  assert.match(run().stderr, /Missing or changed hardware component: .*embedded.provisionprofile/)
  const sign = (bundle, entitlements) => {
    const path = join(dir, 'entitlements.plist')
    writeFileSync(path, entitlements)
    execFileSync('codesign', ['-f', '-s', '-', '--entitlements', path, bundle], { stdio: 'pipe' })
  }
  for (const [bundle, profile, identifier] of [[camera, env.PLAINAPP_CAMERA_PROFILE, id], [app, env.PLAINAPP_CAMERA_APP_PROFILE, 'com.ismartcoding.plain.desktop']]) {
    mkdirSync(join(bundle, 'Contents/MacOS'), { recursive: true })
    writeFileSync(profile, identifier)
    writeFileSync(join(bundle, 'Contents/embedded.provisionprofile'), identifier)
    writeFileSync(join(bundle, 'Contents/Info.plist'), `<plist version="1.0"><dict>
      <key>CFBundleIdentifier</key><string>${identifier}</string><key>CFBundleVersion</key><string>1</string>
      <key>CFBundleExecutable</key><string>fixture</string></dict></plist>`)
    execFileSync('clang', ['-x', 'c', '-', '-o', join(bundle, 'Contents/MacOS/fixture')], { input: 'int main(void) { return 0; }' })
  }
  const read = name => readFileSync(new URL(name, root), 'utf8')
  sign(camera, read('src-tauri/macos-camera/camera.entitlements').replaceAll('TEAM_ID', env.APPLE_TEAM_ID))
  const host = read('src-tauri/entitlements.plist.identity').replace('</dict>', `
    <key>com.apple.application-identifier</key><string>TESTTEAM01.com.ismartcoding.plain.desktop</string>
    <key>com.apple.developer.team-identifier</key><string>TESTTEAM01</string>
    <key>com.apple.developer.system-extension.install</key><true/></dict>`)
  sign(app, host)
  const valid = run()
  assert.equal(valid.status, 0, valid.stderr)
  sign(app, host.replace('</dict>', '<key>com.apple.developer.unexpected</key><true/></dict>'))
  assert.match(run().stderr, /Unexpected host entitlements/)
  writeFileSync(join(resources, names[0]), 'changed')
  assert.match(run().stderr, /Missing or changed hardware component: .*PlainApp-Speaker.pkg/)
})

test('camera build requires a signed extension even outside release CI', t => {
  const dir = mkdtempSync(join(tmpdir(), 'camera-build-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { PATH: '/usr/bin:/bin' }
  for (const name of ['PLAINAPP_CAMERA_PROFILE', 'APPLE_SIGNING_IDENTITY']) {
    const run = spawnSync('bash', ['src-tauri/macos-camera/build.sh', dir], { cwd: root, encoding: 'utf8', env })
    assert.notEqual(run.status, 0)
    assert.ok(run.stderr.includes(name), run.stderr)
    env[name] = join(dir, 'dummy')
  }
})


test('the App Store build excludes the direct-distribution Mac background capability', () => {
  const script = readFileSync(new URL('build-appstore.sh', root), 'utf8')
  const config = script.match(/CONFIG_JSON="\$\(node -e '([\s\S]*?)' "\$APP_IDENTITY"\)"/)
  assert.ok(config)
  const result = JSON.parse(execFileSync('node', ['-e', config[1], 'fixture'], { cwd: root, encoding: 'utf8' }))
  const otherCapabilities = readdirSync(new URL('src-tauri/capabilities/', root))
    .filter(name => name.endsWith('.json') && name !== 'macos-window-background.json')
    .map(name => JSON.parse(readFileSync(new URL('src-tauri/capabilities/' + name, root), 'utf8')).identifier)
  assert.deepEqual(result.app.security.capabilities.sort(), otherCapabilities.sort())
  assert.match(script, /VITE_MAC_APP_STORE=1 VITE_APP_MODE=tauri yarn tauri build/)
})
