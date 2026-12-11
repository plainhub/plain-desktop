import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/api', () => ({
  getApiHeaders: () => ({ 'c-id': 'fixture-client' }),
  getProxyUrl: (path: string) => path,
}))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))

const key = new Uint8Array(32).fill(7)
const indexKey = 'image-file-ids:index'
const scopePrefix = 'c.fixture-client.'
let values: Map<string, string>
let storage: Storage & { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> }

beforeEach(() => {
  vi.useFakeTimers()
  values = new Map()
  storage = {
    get length() { return values.size },
    key: (index: number) => Array.from(values.keys()).sort()[index] ?? null,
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

it('stores one payload per media ID after 100 misses and restores each payload only on demand', async () => {
  const image = await openImages()
  const originals = Array.from({ length: 99 }, (_, index) => image(index))
  expect(image(0)).toBe(originals[0])
  await vi.runAllTimersAsync()
  expect(storage.setItem).not.toHaveBeenCalled()

  originals.push(image(99))
  expect(storage.setItem).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(101)
  expect(values.size).toBe(101)
  expect(originals[0].startsWith(scopePrefix)).toBe(true)
  expect(values.get('image-0')).toBe(originals[0].slice(scopePrefix.length))
  expect(values.get('image-99')).toBe(originals[99].slice(scopePrefix.length))
  expect(JSON.parse(values.get(indexKey)!).ids).toEqual(originals.map((_, i) => 'image-' + i))
  expect([...values.values()].some(v => v.includes(scopePrefix))).toBe(false)
  const partial = image(100)

  storage.getItem.mockClear()
  const restored = await openImages()
  expect(storage.getItem).toHaveBeenCalledExactlyOnceWith(indexKey)
  expect(restored(0)).toBe(originals[0])
  expect(restored(0)).toBe(originals[0])
  expect(storage.getItem.mock.calls).toEqual([[indexKey], ['image-0']])
  expect(Array.from({ length: 100 }, (_, index) => restored(index))).toEqual(originals)
  expect(restored(100)).not.toBe(partial)
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(101)
})

it('evicts the oldest 100 media IDs after reload independently of Web Storage key order', async () => {
  const image = await openImages()
  const originals = Array.from({ length: 4000 }, (_, index) => image(index))
  await vi.runAllTimersAsync()
  expect(values.size).toBe(4001)

  const restored = await openImages()
  expect(restored(0)).toBe(originals[0])
  const newest = Array.from({ length: 100 }, (_, index) => restored(4000 + index))
  expect(storage.removeItem).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(values.size).toBe(4001)
  expect(storage.removeItem.mock.calls).toEqual(newest.map((_, i) => ['image-' + i]))

  const next = await openImages()
  expect(next(100)).toBe(originals[100])
  expect(next(4099)).toBe(newest[99])
  expect(next(0)).not.toBe(originals[0])
})

it('discards obsolete image keys and cancels pending writes on key rotation', async () => {
  const image = await openImages()
  const original = image(0)
  for (let index = 1; index < 100; index++) image(index)
  await vi.runAllTimersAsync()
  for (let index = 100; index < 200; index++) image(index)
  values.set('other-session-data', 'fixture')

  const api = await import('@/lib/api/file')
  const replacement = new Uint8Array(32).fill(8)
  api.prepareBrowserImageFileIds('fixture-device', replacement)
  const fileId = api.getImageFileId(replacement, '/fixtures/0.jpg', 'image-0')
  expect(fileId).not.toBe(original)
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(101)
  expect([...values]).toEqual([['other-session-data', 'fixture']])
})

it('removes retired batch keys without adopting their data', async () => {
  values.set('image-file-ids:0', 'retired batch')
  values.set('other-session-data', 'fixture')
  await openImages()
  await vi.runAllTimersAsync()
  expect([...values]).toEqual([['other-session-data', 'fixture']])
})

it('clears the whole session storage area and cancels a ready batch on logout', async () => {
  const image = await openImages()
  values.set('other-session-data', 'fixture')
  for (let index = 0; index < 100; index++) image(index)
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
  for (let index = 1; index < 200; index++) image(index)
  await vi.runAllTimersAsync()
  expect(image(0)).toBe(original)
  expect(storage.setItem).toHaveBeenCalledTimes(1)
})
