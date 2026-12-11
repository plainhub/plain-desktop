import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/api', () => ({
  getApiHeaders: () => ({ 'c-id': 'fixture-client' }),
  getProxyUrl: (path: string) => path,
}))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))

const key = new Uint8Array(32).fill(7)
let values: Map<string, string>
let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> }

beforeEach(() => {
  vi.useFakeTimers()
  values = new Map()
  storage = {
    getItem: vi.fn((id: string) => values.get(id) ?? null),
    setItem: vi.fn((id: string, value: string) => { values.set(id, value) }),
    removeItem: vi.fn((id: string) => { values.delete(id) }),
    clear: vi.fn(() => values.clear()),
  }
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('sessionStorage', storage)
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function openImages(device = 'fixture-device', token = key) {
  vi.resetModules()
  vi.stubGlobal('window', { fileIdMap: new Map() })
  const api = await import('@/lib/api/file')
  api.prepareBrowserImageFileIds(device, token)
  return (index: number) => api.getImageFileId(token, `/fixtures/${index}.jpg`, `image-${index}`)
}

it('reuses completed batches after reload and excludes hits and partial batches from writes', async () => {
  const image = await openImages()
  const originals = Array.from({ length: 49 }, (_, index) => image(index))
  expect(image(0)).toBe(originals[0])
  await vi.runAllTimersAsync()
  expect(storage.setItem).not.toHaveBeenCalled()

  originals.push(image(49))
  expect(storage.setItem).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(1)
  const batch = JSON.parse([...values.values()][0])
  expect(batch.entries).toHaveLength(50)
  expect(batch.entries[0]).toEqual(['image-0', originals[0]])
  const partial = image(50)

  const restored = await openImages()
  expect(Array.from({ length: 50 }, (_, index) => restored(index))).toEqual(originals)
  expect(restored(50)).not.toBe(partial)
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(1)
})

it('evicts the oldest entries at 4,000 and caps persisted storage to 80 batches', async () => {
  const image = await openImages()
  const originals = Array.from({ length: 4050 }, (_, index) => image(index))
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(81)
  expect(values.size).toBe(80)
  const restored = await openImages()
  expect(restored(50)).toBe(originals[50])
  expect(restored(4049)).toBe(originals[4049])
  expect(restored(0)).not.toBe(originals[0])
})

it('discards obsolete session batches and cancels their pending writes on key rotation', async () => {
  const image = await openImages()
  const original = image(0)
  for (let index = 1; index < 50; index++) image(index)
  await vi.runAllTimersAsync()
  for (let index = 50; index < 100; index++) image(index)

  const api = await import('@/lib/api/file')
  const replacement = new Uint8Array(32).fill(8)
  api.prepareBrowserImageFileIds('fixture-device', replacement)
  const fileId = api.getImageFileId(replacement, '/fixtures/0.jpg', 'image-0')
  expect(fileId).not.toBe(original)
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(1)
  expect(values.size).toBe(0)
})

it('clears the whole session storage area and cancels a ready batch on logout', async () => {
  const image = await openImages()
  values.set('other-session-data', 'fixture')
  for (let index = 0; index < 50; index++) image(index)
  const { clearBrowserSessionStorage } = await import('@/lib/api/image-file-ids')
  clearBrowserSessionStorage()
  await vi.runAllTimersAsync()
  expect(storage.clear).toHaveBeenCalledOnce()
  expect(values.size).toBe(0)
  expect(storage.setItem).not.toHaveBeenCalled()
})

it('continues to reuse IDs in memory when storage rejects a batch', async () => {
  storage.setItem.mockImplementationOnce(() => { throw new Error('Storage quota exceeded') })
  const image = await openImages()
  const original = image(0)
  for (let index = 1; index < 100; index++) image(index)
  await vi.runAllTimersAsync()
  expect(image(0)).toBe(original)
  expect(storage.setItem).toHaveBeenCalledTimes(1)
})
