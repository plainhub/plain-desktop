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

for (const [os, prerequisite] of [
  ['MINGW64_NT', 'bash src-tauri/windows-input/build.sh ../target/windows-input'],
  ['Linux', 'pkg-config --print-errors --exists libpipewire-0.3 libspa-0.2'],
]) {
  test(os + ' runs hardware prerequisites before packaging and propagates failures', t => {
    const dir = mkdtempSync(join(tmpdir(), 'desktop-build-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    for (const cmd of ['uname', 'bash', 'pkg-config', 'yarn']) {
      const body = cmd === 'uname' ? 'echo ' + os : 'echo "' + cmd + ' $*"'
      writeFileSync(join(dir, cmd), '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
    }
    const run = () => spawnSync('/bin/bash', ['build-desktop.sh', '--native', '--debug'], {
      cwd: root, encoding: 'utf8', env: { PATH: dir + ':/usr/bin:/bin' },
    })
    const built = run()
    assert.equal(built.status, 0, built.stderr)
    assert.deepEqual(built.stdout.trim().split('\n'), [prerequisite, 'yarn tauri build --debug -- --locked'])
    writeFileSync(join(dir, prerequisite.split(' ')[0]), '#!/bin/sh\nexit 17\n')
    const failed = run()
    assert.equal(failed.status, 17)
    assert.doesNotMatch(failed.stdout, /tauri build/)
  })
}

test('Linux packages include PipeWire and recommend automatic speaker routing tools', () => {
  const { deb, rpm } = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.linux
  for (const [pkg, library, service] of [[deb, 'libpipewire-0.3-0', 'pipewire-pulse'], [rpm, 'pipewire-libs', 'pipewire-pulseaudio']]) {
    assert.ok(pkg.depends.includes(library))
    for (const tool of ['pipewire', service, 'pulseaudio-utils']) assert.ok(pkg.recommends.includes(tool))
  }
})
