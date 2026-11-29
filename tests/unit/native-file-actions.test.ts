import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { native, invoke, remote } = vi.hoisted(() => ({ native: vi.fn(), invoke: vi.fn(), remote: vi.fn() }))
vi.mock('@/lib/api/native-client', () => ({ nativeGraphql: native }))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: remote }))

import { revealLocalFile, saveLocalFileAs, copyLocalFile } from '../../src/lib/native-file-actions'

beforeEach(() => vi.resetAllMocks())
afterEach(() => vi.restoreAllMocks())

it('resolves references through native Rust before invoking OS file actions', async () => {
  invoke.mockImplementation(async (command) => command === 'native_file_paths' ? ['/data/files/resolved.txt'] : undefined)
  await revealLocalFile('fid:attachment.txt')
  await saveLocalFileAs('app://notes/report.txt', 'Report.txt')
  await copyLocalFile('file:///data/document%20name.txt')
  expect(invoke.mock.calls).toEqual([
    ['native_file_paths', { paths: ['fid:attachment.txt'] }],
    ['reveal_file', { path: '/data/files/resolved.txt' }],
    ['native_file_paths', { paths: ['app://notes/report.txt'] }],
    ['save_file_as', { path: '/data/files/resolved.txt', name: 'Report.txt' }],
    ['native_file_paths', { paths: ['file:///data/document%20name.txt'] }],
    ['copy_file_to_clipboard', { path: '/data/files/resolved.txt' }],
  ])
  expect(native).not.toHaveBeenCalled()
  expect(remote).not.toHaveBeenCalled()
})

it('never invokes an OS file action after an unresolved or refused reference', async () => {
  for (const response of [undefined, null, [null], [], '/invalid-shape', [42]]) {
    invoke.mockResolvedValueOnce(response)
    await expect(saveLocalFileAs('fid:missing', 'Missing.txt')).rejects.toThrow()
  }
  invoke.mockRejectedValueOnce(new Error('Read denied'))
  await expect(saveLocalFileAs('fid:missing', 'Missing.txt')).rejects.toThrow('Read denied')
  expect(invoke.mock.calls.every(([command]) => command === 'native_file_paths')).toBe(true)
})

it('propagates OS action failures to the calling UI', async () => {
  invoke.mockResolvedValueOnce(['/data/document.txt']).mockRejectedValueOnce(new Error('File no longer exists'))
  await expect(revealLocalFile('fid:document.txt')).rejects.toThrow('File no longer exists')
})
