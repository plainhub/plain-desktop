import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFile } from '@/lib/tauri-plugins'

const invoke = vi.fn()
beforeEach(() => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('keeps the selected path and accepts binary and array responses', async () => {
  const path = 'C:\\Photos\\trip 1.jpg'
  invoke.mockResolvedValueOnce(new Uint8Array([1, 255]).buffer).mockResolvedValueOnce([2, 3])
  expect(await readFile(path)).toEqual(new Uint8Array([1, 255]))
  expect(await readFile(path)).toEqual(new Uint8Array([2, 3]))
  expect(invoke).toHaveBeenCalledWith('plugin:fs|read_file', expect.objectContaining({ path }), undefined)
})
