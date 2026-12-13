import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let clientId = 'fixture-client'
vi.mock('@/lib/api/api', () => ({
  getApiHeaders: () => ({ 'c-id': clientId }),
  getProxyUrl: (path: string) => path,
}))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))

const key = new Uint8Array(32).fill(7)
const prefix = 'media-file-ids:'
const mediaId = (i: number) => '01900000-0000-7000-8000-' + i.toString(16).padStart(12, '0')
let values: Map<string, string>
let storage: Storage & { key: ReturnType<typeof vi.fn>; getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> }

beforeEach(() => {
  vi.useFakeTimers()
  clientId = 'fixture-client'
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

async function openMedia(device = 'fixture-device', token = key) {
  vi.resetModules()
  vi.stubGlobal('window', {})
  const api = await import('@/lib/api/file')
  api.initMediaFileIds(device, token)
  return (index: number) => api.getFileId(token, '/fixtures/' + index + '.jpg', mediaId(index))
}

describe.each([['Web', false], ['桌面', true]])('%s media cache', (_, desktop) => {
  it('restores thumbnail URLs after reload without enumerating sessionStorage on read', async () => {
    vi.stubGlobal('__IS_TAURI__', desktop)
    const media = await openMedia()
    const originals = Array.from({ length: 51 }, (_, i) => media(i))
    expect(storage.setItem).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(0)
    expect(storage.setItem).toHaveBeenCalledTimes(50)
    await vi.runAllTimersAsync()
    expect(storage.setItem).toHaveBeenCalledTimes(51)
    expect([...values.keys()].every(k => k.startsWith(prefix))).toBe(true)

    expect([...values.values()]).toEqual(originals.map(id => id.slice(`c.${clientId}.`.length)))

    storage.getItem.mockClear()
    storage.key.mockClear()
    const restored = await openMedia()
    expect(storage.getItem).not.toHaveBeenCalled()
    expect(restored(0)).toBe(originals[0])
    expect(restored(0)).toBe(originals[0])
    expect(storage.getItem).toHaveBeenCalledTimes(1)
    expect(storage.key).not.toHaveBeenCalled()
    expect(restored(50)).toBe(originals[50])
  })
})

it('isolates the same media ID by device, client and token', async () => {
  const original = (await openMedia())(0)
  await vi.runAllTimersAsync()
  expect((await openMedia('other-device'))(0)).not.toBe(original)
  expect((await openMedia('fixture-device', new Uint8Array(32).fill(8)))(0)).not.toBe(original)
  clientId = 'other-client'
  expect((await openMedia())(0)).toMatch(/^c\.other-client\./)
  clientId = 'fixture-client'
  expect((await openMedia())(0)).toBe(original)
})

it('cancels pending writes when the media context changes', async () => {
  const before = await openMedia()
  before(0)
  const api = await import('@/lib/api/file')
  api.initMediaFileIds('other-device', key)
  await vi.runAllTimersAsync()
  expect(storage.setItem).not.toHaveBeenCalled()
})

it('does not read or migrate the old storage scheme', async () => {
  values.set(mediaId(0), 'old-payload')
  values.set('image-file-ids:index', 'legacy')
  const media = await openMedia()
  expect(media(0)).not.toBe('c.fixture-client.old-payload')
  expect(storage.getItem).toHaveBeenCalledTimes(1)
  expect(storage.getItem.mock.calls[0][0]).toMatch(/^media-file-ids:/)
  await vi.runAllTimersAsync()
  expect(storage.removeItem).not.toHaveBeenCalled()
})

it('keeps the storage budget without removing unrelated keys', async () => {
  values.set('unrelated', 'keep')
  for (let i = 0; i < 4000; i++) values.set(prefix + 'existing:' + i, 'fixture')
  const media = await openMedia()
  const original = media(0)
  await vi.runAllTimersAsync()
  expect(values.size).toBe(4001)
  expect(values.get('unrelated')).toBe('keep')
  expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(prefix + 'existing:0')
  expect((await openMedia())(0)).toBe(original)
})

it('persists a single photo-library ID', async () => {
  await openMedia()
  const path = 'ph://photo/L0/001'
  const id = 'photos:photo/L0/001'
  const original = (await import('@/lib/api/file')).getFileId(key, path, id)
  await vi.runAllTimersAsync()
  await openMedia()
  expect((await import('@/lib/api/file')).getFileId(key, path, id)).toBe(original)
})

it('keeps URLs stable when sessionStorage reads or writes fail', async () => {
  storage.getItem.mockImplementationOnce(() => { throw new Error('Storage blocked') })
  const media = await openMedia()
  const first = media(0)
  expect(media(0)).toBe(first)
  expect(storage.setItem).not.toHaveBeenCalled()
  storage.setItem.mockImplementationOnce(() => { throw new Error('Storage quota exceeded') })
  const reopened = await openMedia()
  const second = reopened(1)
  await vi.runAllTimersAsync()
  expect(reopened(1)).toBe(second)
  expect(storage.setItem).toHaveBeenCalledTimes(1)
})

it('clears session storage and cancels pending work at logout', async () => {
  const media = await openMedia()
  values.set('other-session-data', 'fixture')
  media(0)
  const { clearBrowserSessionStorage } = await import('@/lib/api/media-file-ids')
  clearBrowserSessionStorage()
  await vi.runAllTimersAsync()
  expect(storage.clear).toHaveBeenCalledOnce()
  expect(values.size).toBe(0)
  expect(storage.setItem).not.toHaveBeenCalled()
})
