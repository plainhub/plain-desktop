import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')

test('the dev profile skips the optimizer for business packages', () => {
  const profiles = new Map(read('Cargo.toml').split(/^\[([^\]\r\n]+)\]\s*$/m).slice(1)
    .flatMap((part, index, parts) => index % 2 ? [] : [[part, parts[index + 1]]]))
  assert.match(profiles.get('profile.dev'), /^opt-level\s*=\s*0$/m)
  assert.match(profiles.get('profile.dev'), /^incremental\s*=\s*false$/m)
  for (const name of ['plain-rs', 'plain-server']) {
    assert.match(profiles.get(`profile.dev.package.${name}`), /^opt-level\s*=\s*0$/m)
  }
  assert.match(profiles.get('profile.dev.package.plain-libs'), /^opt-level\s*=\s*3$/m)
  assert.match(profiles.get('profile.dev.package."*"'), /^opt-level\s*=\s*3$/m)
})

test('the shell emits only the Rust library consumed by the executable', () => {
  const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--no-deps', '--offline', '--locked'], {
    cwd: root,
    encoding: 'utf8',
  }))
  const app = metadata.packages.find(pkg => pkg.name === 'PlainApp')
  assert.deepEqual(app.targets.find(target => target.name === 'plainapp_lib').crate_types, ['rlib'])
})

test('the preview packages without release optimization', () => {
  const { scripts } = JSON.parse(read('package.json'))
  assert.equal(scripts['build:tauri:preview'], 'bash build-desktop.sh --native --debug')
  assert.equal(scripts['build:tauri'], 'bash build-desktop.sh --native')
})

for (const [os, ...prerequisites] of [
  ['MINGW64_NT', 'node src-tauri/windows-audio/bundle.mjs', 'bash src-tauri/windows-input/build.sh ../target/windows-input'],
  ['Linux', 'pkg-config --print-errors --exists libpipewire-0.3 libspa-0.2'],
]) {
  test(os + ' runs hardware prerequisites before packaging and propagates failures', t => {
    const dir = mkdtempSync(join(tmpdir(), 'desktop-build-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    for (const cmd of ['uname', 'node', 'bash', 'pkg-config', 'yarn']) {
      const body = cmd === 'uname' ? 'echo ' + os : 'echo "' + cmd + ' $*"'
      writeFileSync(join(dir, cmd), '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
    }
    const run = () => spawnSync('/bin/bash', ['build-desktop.sh', '--native', '--debug'], {
      cwd: root, encoding: 'utf8', env: { PATH: dir + ':/usr/bin:/bin' },
    })
    const built = run()
    assert.equal(built.status, 0, built.stderr)
    assert.deepEqual(built.stdout.trim().split('\n'), [...prerequisites, 'yarn tauri build --debug -- --locked'])
    for (const prerequisite of prerequisites) {
      const stub = join(dir, prerequisite.split(' ')[0])
      const original = readFileSync(stub)
      writeFileSync(stub, '#!/bin/sh\nexit 17\n')
      const failed = run()
      assert.equal(failed.status, 17)
      assert.doesNotMatch(failed.stdout, /tauri build/)
      writeFileSync(stub, original)
    }
  })
}

test('Linux packages include PipeWire and recommend automatic audio routing tools', () => {
  const { deb, rpm } = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.linux
  for (const [pkg, library, service] of [[deb, 'libpipewire-0.3-0', 'pipewire-pulse'], [rpm, 'pipewire-libs', 'pipewire-pulseaudio']]) {
    assert.ok(pkg.depends.includes(library))
    for (const tool of ['pipewire', service, 'pulseaudio-utils']) assert.ok(pkg.recommends.includes(tool))
  }
})

test('the main window can launch the bundled Windows audio driver installer', () => {
  const capability = JSON.parse(read('src-tauri/capabilities/default.json'))
  assert.ok(capability.windows.includes('main'))
  assert.ok(capability.permissions.includes('allow-desktop-commands'))
  const permission = read('src-tauri/permissions/desktop.toml').split('[[permission]]')
    .find(block => block.includes('identifier = "allow-desktop-commands"'))
  assert.match(permission, /commands\.allow\s*=\s*\[[^\]]*"native_cable_setup"/)
  assert.match(read('src-tauri/src/bootstrap.rs'), /::input::native_cable_setup,/)
})

test('Windows audio setup and update use the same pinned, signed driver and never uninstall', () => {
  const bundle = read('src-tauri/windows-audio/bundle.mjs')
  const setup = read('src-tauri/windows-audio/open-setup.ps1')
  const archive = bundle.match(/const name = '([^']+)'/)[1]
  const digest = bundle.match(/const expected = '([a-f0-9]{64})'/)[1]
  for (const path of ['src-tauri/installer-hooks.nsh', 'src-tauri/windows-input/input.wxs', 'src-tauri/windows-audio/open-setup.ps1']) {
    assert.ok(read(path).includes(archive), path)
  }
  assert.ok(setup.includes(digest))
  assert.ok(setup.indexOf('Get-FileHash') >= 0 && setup.indexOf('Get-FileHash') < setup.indexOf('Expand-Archive'))
  assert.ok(setup.indexOf('Get-AuthenticodeSignature') >= 0 && setup.indexOf('Get-AuthenticodeSignature') < setup.indexOf('Start-Process'))
  assert.match(setup, /'update'[\s\S]*pnputil\.exe[\s\S]*\/add-driver.*\/install/)
  assert.match(setup, /'install'[\s\S]*Start-Process -FilePath \$setup/)
  assert.doesNotMatch(setup, /\/delete-driver|\/uninstall|\/force\b|\/reboot\b/i)
  assert.match(setup, /\$process\.ExitCode -ne 0/)
})

test('the driver comparison uses the DriverVer of the exact Windows Pack46 archive', () => {
  const bundle = read('src-tauri/windows-audio/bundle.mjs')
  // Review vbMmeCable64_win10.inf and update this pair together on every package change.
  const versions = new Map([['bc44e8974191a5a2427d6c979e2dab08dbb09925f3f435dfa2f0ba3e45b6eb90', '3.5.2.0']])
  const hash = bundle.match(/const expected = '([a-f0-9]{64})'/)[1]
  const driver = read('src-tauri/src/commands/native/windows_hardware/driver.rs')
  const parts = driver.match(/const BUNDLED: \[u16; 4\] = \[([0-9, ]+)\]/)[1]
  assert.equal(parts.split(',').map(Number).join('.'), versions.get(hash))
})
