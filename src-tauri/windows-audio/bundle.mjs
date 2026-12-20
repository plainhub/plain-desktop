// Keep the manufacturer's archive intact. Never run the setup program during the build.
import { URL } from 'node:url'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const name = 'VBCABLE_Driver_Pack46.zip'
const expected = 'bc44e8974191a5a2427d6c979e2dab08dbb09925f3f435dfa2f0ba3e45b6eb90'
const dir = new URL('../target/windows-input/', import.meta.url)
const file = new URL(name, dir)
const cached = existsSync(file)
const bytes = cached ? readFileSync(file) : execFileSync('curl', [
  '--fail', '--silent', '--show-error', '--proto', '=https', '--retry', '2', '--max-time', '60',
  'https://download.vb-audio.com/Download_CABLE/' + name,
], { maxBuffer: 2 * 1024 * 1024 })
if (createHash('sha256').update(bytes).digest('hex') !== expected) {
  throw new Error('Unexpected VB-CABLE archive. Verify the vendor release before packaging.')
}
if (!cached) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, bytes, { flag: 'wx' })
}
