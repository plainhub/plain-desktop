import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let clientId = 'fixture-client'
vi.mock('@/lib/api/api', () => ({
  getApiHeaders: () => ({ 'c-id': clientId }),
  getProxyUrl: (path: string) => path,
}))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))

const key = new Uint8Array(32).fill(7)
const sessionKey = 'media-session'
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
    expect([...values.keys()]).toEqual([sessionKey])
    storage.setItem.mockClear()
    const originals = Array.from({ length: 51 }, (_, i) => media(i))
    expect(storage.setItem).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(0)
    expect(storage.setItem).toHaveBeenCalledTimes(50)
    await vi.runAllTimersAsync()
    expect(storage.setItem).toHaveBeenCalledTimes(51)
    expect(values.size).toBe(52)
    originals.forEach((id, i) => expect(values.get(mediaId(i))).toBe(id.slice(`c.${clientId}.`.length)))

    storage.getItem.mockClear()
    storage.key.mockClear()
    const restored = await openMedia()
    expect(storage.getItem).toHaveBeenCalledExactlyOnceWith(sessionKey)
    expect(storage.clear).not.toHaveBeenCalled()
    storage.getItem.mockClear()
    expect(restored(0)).toBe(originals[0])
    expect(restored(0)).toBe(originals[0])
    expect(storage.getItem).toHaveBeenCalledTimes(1)
    expect(storage.key).not.toHaveBeenCalled()
    expect(restored(50)).toBe(originals[50])
  })
})

it('clears the tab on device changes and never restores the previous device cache', async () => {
  const original = (await openMedia())(0)
  await vi.runAllTimersAsync()
  values.set('other', 'fixture')
  const next = await openMedia('other-device')
  expect(storage.clear).toHaveBeenCalledOnce()
  expect([...values.keys()]).toEqual([sessionKey])
  expect(next(0)).not.toBe(original)
  await vi.runAllTimersAsync()
  expect((await openMedia())(0)).not.toBe(original)
})

it.each(['client', 'token'])('invalidates only media entries when the %s changes', async field => {
  const original = (await openMedia())(0)
  await vi.runAllTimersAsync()
  values.set('other', 'fixture')
  if (field === 'client') clientId = 'other-client'
  const next = await openMedia('fixture-device', field === 'token' ? new Uint8Array(32).fill(8) : key)
  expect(values.has(mediaId(0))).toBe(false)
  expect(values.get('other')).toBe('fixture')
  expect(next(0)).not.toBe(original)
  expect(next(0)).toMatch(new RegExp('^c[.]' + clientId + '[.]'))
})

it('keeps pending media writes in the source desktop window when switching devices', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  const media = await openMedia()
  const native = await import('@/lib/api/native-invoke')
  const open = vi.spyOn(native, 'invoke').mockResolvedValue(undefined)
  try {
    const { switchDevice } = await import('@/lib/device/switch-device')
    media(0)
    await switchDevice(mediaId(1))
    await vi.runAllTimersAsync()
    expect(open).toHaveBeenCalledWith('open_device_window', { deviceId: mediaId(1) })
    expect(storage.clear).not.toHaveBeenCalled()
    expect(values.has(mediaId(0))).toBe(true)
  } finally {
    open.mockRestore()
  }
})

it('clears storage before navigating away and cancels pending writes only for a different device', async () => {
  const media = await openMedia()
  const location = { pathname: '/' + mediaId(1) + '/images', search: '', hash: '', href: '' }
  vi.stubGlobal('window', { location })
  const { switchDevice } = await import('@/lib/device/switch-device')
  media(0)
  switchDevice(mediaId(1))
  await vi.runAllTimersAsync()
  expect(values.has(mediaId(0))).toBe(true)
  media(2)
  switchDevice(mediaId(3))
  expect(location.href).toBe('/' + mediaId(3) + '/images')
  expect(storage.clear).toHaveBeenCalledOnce()
  await vi.runAllTimersAsync()
  expect(values.size).toBe(0)
})

it('cancels pending writes when the media context changes', async () => {
  const before = await openMedia()
  before(0)
  const api = await import('@/lib/api/file')
  api.initMediaFileIds('other-device', key)
  await vi.runAllTimersAsync()
  expect([...values.keys()]).toEqual([sessionKey])
})

it('ignores media entries without a session marker', async () => {
  values.set(mediaId(0), 'old-payload')
  const media = await openMedia()
  expect(media(0)).not.toBe('c.fixture-client.old-payload')
  await vi.runAllTimersAsync()
  expect(values.get(mediaId(0))).not.toBe('old-payload')
})

it('keeps the storage budget without removing unrelated keys', async () => {
  await openMedia()
  values.set('unrelated', 'keep')
  for (let i = 1; i <= 4000; i++) values.set(mediaId(i), 'fixture')
  const media = await openMedia()
  const original = media(0)
  await vi.runAllTimersAsync()
  expect(values.size).toBe(4002)
  expect(values.get('unrelated')).toBe('keep')
  expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(mediaId(1))
  expect((await openMedia())(0)).toBe(original)
})

it.each([
  ['photos:photo/L0/001', 'ph://photo/L0/001'],
  ['1000000042', '/fixtures/video.mp4'],
])('persists a single system media ID %s', async (id, path) => {
  await openMedia()
  const original = (await import('@/lib/api/file')).getFileId(key, path, id)
  await vi.runAllTimersAsync()
  expect(values.get(id)).toBe(original.slice(`c.${clientId}.`.length))
  await openMedia()
  expect((await import('@/lib/api/file')).getFileId(key, path, id)).toBe(original)
})

it('keeps URLs stable when sessionStorage reads or writes fail', async () => {
  storage.getItem.mockImplementationOnce(() => { throw new Error('Storage blocked') })
  const media = await openMedia()
  const first = media(0)
  expect(media(0)).toBe(first)
  expect(storage.setItem).not.toHaveBeenCalled()
  const reopened = await openMedia()
  storage.setItem.mockClear()
  storage.setItem.mockImplementationOnce(() => { throw new Error('Storage quota exceeded') })
  const second = reopened(1)
  await vi.runAllTimersAsync()
  expect(reopened(1)).toBe(second)
  expect(storage.setItem).toHaveBeenCalledTimes(1)
})

it('clears session storage and cancels pending work at logout', async () => {
  const media = await openMedia()
  storage.setItem.mockClear()
  values.set('other-session-data', 'fixture')
  media(0)
  const { clearBrowserSessionStorage } = await import('@/lib/api/media-file-ids')
  clearBrowserSessionStorage()
  await vi.runAllTimersAsync()
  expect(storage.clear).toHaveBeenCalledOnce()
  expect(values.size).toBe(0)
  expect(storage.setItem).not.toHaveBeenCalled()
})
