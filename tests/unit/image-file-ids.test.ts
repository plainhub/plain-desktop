import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/api', () => ({
  getApiHeaders: () => ({ 'c-id': 'fixture-client' }),
  getProxyUrl: (path: string) => path,
}))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))

const key = new Uint8Array(32).fill(7)
const indexKey = 'image-file-ids:index'
const sessionKey = 'image-file-ids:session'
const scopePrefix = 'c.fixture-client.'
const imageId = (i: number) => '01900000-0000-7000-8000-' + i.toString(16).padStart(12, '0')
let values: Map<string, string>
let storage: Storage & { key: ReturnType<typeof vi.fn>; getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> }

beforeEach(() => {
  vi.useFakeTimers()
  values = new Map()
  storage = {
    get length() { return values.size },
    key: vi.fn((index: number) => Array.from(values.keys())[index] ?? null),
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
  return (index: number) => api.getImageFileId(token, '/fixtures/' + index + '.jpg', imageId(index))
}

it('persists a full 50-image page and restores each payload only on demand', async () => {
  const image = await openImages()
  const originals = Array.from({ length: 49 }, (_, index) => image(index))
  expect(image(0)).toBe(originals[0])
  await vi.runAllTimersAsync()
  expect(storage.setItem).not.toHaveBeenCalled()

  originals.push(image(49))
  expect(storage.setItem).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(51)
  expect(values.size).toBe(51)
  expect(originals[0].startsWith(scopePrefix)).toBe(true)
  expect(values.get(imageId(0))).toBe(originals[0].slice(scopePrefix.length))
  expect(values.get(imageId(49))).toBe(originals[49].slice(scopePrefix.length))
  expect(values.get(sessionKey)).toMatch(/^[0-9a-f]{64}$/)
  expect(values.has(indexKey)).toBe(false)
  expect([...values.values()].some(v => v.includes(scopePrefix))).toBe(false)
  const partial = image(50)

  storage.getItem.mockClear()
  storage.key.mockClear()
  const restored = await openImages()
  expect(storage.getItem).toHaveBeenCalledExactlyOnceWith(sessionKey)
  expect(storage.key).not.toHaveBeenCalled()
  expect(restored(0)).toBe(originals[0])
  expect(restored(0)).toBe(originals[0])
  expect(storage.getItem.mock.calls).toEqual([[sessionKey], [imageId(0)]])
  expect(Array.from({ length: 50 }, (_, index) => restored(index))).toEqual(originals)
  expect(restored(50)).not.toBe(partial)
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(51)
})

it('evicts 100 cached media IDs in browser enumeration order after reload', async () => {
  const image = await openImages()
  const originals = Array.from({ length: 4000 }, (_, index) => image(index))
  await vi.runAllTimersAsync()
  expect(values.size).toBe(4001)
  values.set('other-session-data', 'fixture')
  const enumerated = [...values.keys()].reverse()
  storage.key.mockImplementation((i: number) => enumerated[i] ?? null)

  const restored = await openImages()
  expect(restored(0)).toBe(originals[0])
  const newest = Array.from({ length: 100 }, (_, index) => restored(4000 + index))
  expect(storage.removeItem).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(values.size).toBe(4002)
  expect(values.get('other-session-data')).toBe('fixture')
  expect(storage.removeItem.mock.calls).toEqual(newest.map((_, i) => [imageId(3999 - i)]))
  expect(storage.setItem.mock.calls.filter(([id]) => id === sessionKey)).toHaveLength(1)

  const next = await openImages()
  expect(next(0)).toBe(originals[0])
  expect(next(4099)).toBe(newest[99])
  expect(next(3999)).not.toBe(originals[3999])
})

it('discards obsolete image keys and cancels pending writes on key rotation', async () => {
  const image = await openImages()
  const original = image(0)
  for (let index = 1; index < 50; index++) image(index)
  await vi.runAllTimersAsync()
  for (let index = 50; index < 100; index++) image(index)
  values.set('other-session-data', 'fixture')

  const api = await import('@/lib/api/file')
  const replacement = new Uint8Array(32).fill(8)
  api.prepareBrowserImageFileIds('fixture-device', replacement)
  const fileId = api.getImageFileId(replacement, '/fixtures/0.jpg', imageId(0))
  expect(fileId).not.toBe(original)
  await vi.runAllTimersAsync()
  expect(storage.setItem).toHaveBeenCalledTimes(51)
  expect([...values]).toEqual([['other-session-data', 'fixture']])
})

it('keeps current-session values while replacing the old order index with a session marker', async () => {
  const image = await openImages()
  const original = image(0)
  for (let i = 1; i < 50; i++) image(i)
  await vi.runAllTimersAsync()
  const session = values.get(sessionKey)
  values.delete(sessionKey)
  values.set(indexKey, JSON.stringify({ session, ids: Array.from({ length: 50 }, (_, i) => imageId(i)) }))
  storage.setItem.mockClear()

  const restored = await openImages()
  expect(restored(0)).toBe(original)
  expect(storage.setItem).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(values.get(sessionKey)).toBe(session)
  expect(values.has(indexKey)).toBe(false)
  expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(sessionKey, session)
})

it('persists and restores photo library IDs in the same storage', async () => {
  const image = await openImages()
  const api = await import('@/lib/api/file')
  const photoPath = 'ph://photo/L0/001'
  const photoId = 'photos:photo/L0/001'
  const original = api.getImageFileId(key, photoPath, photoId)
  for (let i = 0; i < 49; i++) image(i)
  await vi.runAllTimersAsync()
  expect(values.get(photoId)).toBe(original.slice(scopePrefix.length))

  await openImages()
  const restored = await import('@/lib/api/file')
  expect(restored.getImageFileId(key, photoPath, photoId)).toBe(original)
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
  for (let index = 1; index < 200; index++) image(index)
  await vi.runAllTimersAsync()
  expect(image(0)).toBe(original)
  expect(storage.setItem).toHaveBeenCalledTimes(1)
})
