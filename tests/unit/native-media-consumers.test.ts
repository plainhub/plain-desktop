import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ISource } from '@/components/lightbox/types'

const fixture = vi.hoisted(() => ({ invoke: vi.fn(), reference: vi.fn() }))
vi.mock('@/hooks/native-resource-url', () => ({
  isNativeResourceUrl: (url: string) => /^(plain-resource:\/\/file\/|https?:\/\/plain-resource\.file\/)/.test(url),
  nativeResourceReference: fixture.reference,
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: fixture.invoke }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => true }))

import { openImageEditor, openMediaInWindow, openWindow } from '@/lib/api/tauri-window'

const current = '706c6169-0001-8000-8000-000000000003'
const source = (src: string, path = 'fid:owned-image'): ISource => ({
  src, path, name: 'image name.png', size: 4, durationMs: 0,
})

beforeEach(() => {
  vi.resetAllMocks()
  fixture.invoke.mockResolvedValue(undefined)
  vi.stubGlobal('window', { location: { pathname: `/${current}/audios` } })
  fixture.reference.mockReturnValue({ path: 'fid:owned-image', target: { kind: 'LOCAL' } })
  vi.stubGlobal('__IS_TAURI__', true)
})
afterEach(() => vi.unstubAllGlobals())

it.each(['plain-resource://file/old-owner', 'http://plain-resource.file/old-owner'])('reopens %s in the preview owner from its original reference', async (url) => {
  const original = { ...source(url), playbackUrl: url, transcoded: true, thumbnail: url }
  await openMediaInWindow(original)
  expect(fixture.invoke).toHaveBeenCalledExactlyOnceWith('media_preview_activate', {
    path: '/media-preview?path=fid%3Aowned-image&name=image+name.png&size=4',
  })
  expect(original.src).toBe(url)
  expect(fixture.invoke.mock.calls.some(([command]) => command === 'native_resource_close')).toBe(false)
})

it.each(['plain-resource://file/old-owner', 'https://plain-resource.file/old-owner'])('passes only the original reference to a local image-editor window for %s', async (url) => {
  const popup = vi.fn()
  vi.stubGlobal('window', { open: popup, location: window.location })
  fixture.reference.mockReturnValue({ path: 'app://images/image name.png', target: { kind: 'LOCAL' } })
  await openImageEditor(source(url, 'app://images/image name.png'))
  const [command, args] = fixture.invoke.mock.calls[0]
  expect(command).toBe('open_window')
  const route = new URL(args.path, 'https://fixture.invalid')
  expect(route.pathname).toBe('/image-editor/new')
  expect(route.searchParams.get('reference')).toBe('app://images/image name.png')
  expect(route.searchParams.get('name')).toBe('image name.png')
  expect(route.searchParams.has('src')).toBe(false)
  expect(route.searchParams.has('__cid')).toBe(false)
  expect(popup).not.toHaveBeenCalled()
})

it('refuses an expired native cross-window handoff rather than guessing its target', async () => {
  fixture.reference.mockImplementation(() => { throw new Error('Native resource is no longer available') })
  await expect(openMediaInWindow(source('plain-resource://file/expired'))).rejects.toThrow('no longer available')
  await expect(openImageEditor(source('plain-resource://file/expired'))).rejects.toThrow('no longer available')
  expect(fixture.invoke).not.toHaveBeenCalled()
})

it('preserves the original peer target when a native resource opens another window', async () => {
  fixture.reference.mockReturnValue({ path: '/peer/image.png', target: { kind: 'PEER', peerId: '706c6169-f45a-86eb-9c88-7d09ffcfff20' } })
  await openMediaInWindow(source('plain-resource://file/handle'))
  const preview = new URL(fixture.invoke.mock.calls[0][1].path, 'https://fixture.invalid')
  expect(preview.pathname).toBe('/706c6169-f45a-86eb-9c88-7d09ffcfff20/media-preview')
  expect(preview.searchParams.get('path')).toBe('/peer/image.png')
  expect(preview.searchParams.has('src')).toBe(false)
  await openImageEditor(source('plain-resource://file/handle'))
  const route = new URL(fixture.invoke.mock.calls[1][1].path, 'https://fixture.invalid')
  expect(route.searchParams.get('reference')).toBe('/peer/image.png')
  expect(route.pathname).toBe('/706c6169-f45a-86eb-9c88-7d09ffcfff20/image-editor/new')
})

it('preserves external and remote source URLs instead of treating their paths as local references', async () => {
  const popup = vi.fn()
  vi.stubGlobal('window', { open: popup, location: window.location })
  const remote = source('https://device.invalid/fs?id=encrypted&size=LG', '/remote/image.png')
  await openMediaInWindow(remote)
  const preview = new URL(fixture.invoke.mock.calls[0][1].path, 'https://fixture.invalid')
  expect(preview.pathname).toBe(`/${current}/media-preview`)
  expect(preview.searchParams.get('src')).toBe(remote.src)
  await openImageEditor(remote)
  const route = new URL(popup.mock.calls[0][0], 'https://fixture.invalid')
  expect(route.searchParams.get('src')).toBe(remote.src)
  expect(route.searchParams.has('reference')).toBe(false)
  expect(route.pathname).toBe('/706c6169-0001-8000-8000-000000000003/image-editor/new')
})

it('does not fetch native media bytes as JSON when HEVC is unavailable', async () => {
  const fetch = vi.fn()
  const canPlayType = vi.fn().mockReturnValue('')
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('document', { createElement: () => ({ canPlayType }) })
  const { ensurePlayableVideoUrl } = await import('@/lib/video-codec')
  for (const url of ['plain-resource://file/video', 'http://plain-resource.file/video']) {
    expect(await ensurePlayableVideoUrl(url)).toEqual({ url, transcoded: false })
  }
  expect(fetch).not.toHaveBeenCalled()
  expect(canPlayType).not.toHaveBeenCalled()
})

it('retains HTTP codec probing and HEVC transcoding for remote resources', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ codec: 'hvc1' }) })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('document', { createElement: () => ({ canPlayType: () => '' }) })
  const { ensurePlayableVideoUrl } = await import('@/lib/video-codec')
  const result = await ensurePlayableVideoUrl('https://device.invalid/fs?id=video&action=PREVIEW')
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://device.invalid/fs?id=video&action=PROBE')
  expect(result).toEqual({ url: 'https://device.invalid/fs?id=video&action=TRANSCODE', transcoded: true })
})

it('does not fetch a video from a direct URL as JSON before handing it to the player', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('document', { createElement: () => ({ canPlayType: () => '' }) })
  const { ensurePlayableVideoUrl } = await import('@/lib/video-codec')
  for (const url of ['https://fixture.invalid/video.mp4', 'blob:https://fixture.invalid/video']) {
    expect(await ensurePlayableVideoUrl(url)).toEqual({ url, transcoded: false })
  }
  expect(fetch).not.toHaveBeenCalled()
})


it('encodes the preview’s media fields once and keeps the selected peer', async () => {
  const video = {
    ...source('https://device.invalid/fs?id=video&size=LG', '/peer/a + #视频.mp4'),
    name: 'a + #视频.mp4', extension: 'mp4', durationMs: 30000,
    fileId: 'file/id', thumbnail: 'https://device.invalid/fs?id=preview', viewOriginImage: true,
  }
  await openMediaInWindow(video)
  expect(fixture.invoke).toHaveBeenCalledOnce()
  const [command, args] = fixture.invoke.mock.calls[0]
  const preview = new URL(args.path, 'https://fixture.invalid')
  expect(command).toBe('media_preview_activate')
  expect(Object.keys(args)).toEqual(['path'])
  expect(preview.pathname).toBe(`/${current}/media-preview`)
  expect(Object.fromEntries(preview.searchParams)).toEqual({
    src: video.src, path: video.path, name: video.name, size: '4', durationMs: '30000',
    fileId: video.fileId, ext: 'mp4', thumbnail: video.thumbnail, origin: '1',
  })
})

it('opens the same page on different peers using distinct native window URLs', async () => {
  const other = '706c6169-f45a-86eb-9c88-7d09ffcfff20'
  await openWindow('/audios?sort=name')
  await openWindow(`/${other}/audios?sort=name`)
  await openWindow('/audios?sort=name', '')
  expect(fixture.invoke.mock.calls).toEqual([
    ['open_window', { path: '/706c6169-0001-8000-8000-000000000003/audios?sort=name' }],
    ['open_window', { path: `/${other}/audios?sort=name` }],
    ['open_window', { path: '/audios?sort=name' }],
  ])
})

it('preserves the web image source and caption when opening a new window', async () => {
  const src = 'https://images.example.org/photo?id=1&size=full'
  const image = { ...source(src, ''), name: 'Landscape', imageOrigin: 'web' as const, viewOriginImage: true }
  await openMediaInWindow(image)
  const query = new URL(fixture.invoke.mock.calls[0][1].path, 'https://fixture.invalid').searchParams
  expect(query.get('imageOrigin')).toBe('web')
  expect(query.get('src')).toBe(src)
  expect(query.get('name')).toBe('Landscape')
})
