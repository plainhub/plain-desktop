import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRenderer, defineComponent, h, nextTick, reactive, ref } from 'vue'
import type { ISource } from '@/components/lightbox/types'

const fixture = vi.hoisted(() => ({ invoke: vi.fn(), startVideo: vi.fn(async (_ready: Promise<HTMLVideoElement | undefined>, _media: unknown, _active: () => boolean) => undefined), store: undefined as any }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: fixture.invoke }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: async () => 'document' }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => true }))
vi.mock('@/lib/device/client-id', () => ({ getRemoteClientId: () => '' }))
vi.mock('@/lib/device/login-peers', () => ({ getLoginPeerRevision: () => 0 }))
vi.mock('@/lib/api/file', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/file')>(), download: vi.fn(),
}))
vi.mock('@/lib/api/api', () => ({
  getProxyUrl: (path: string) => `http://127.0.0.1:8910${path}`,
  getApiHeaders: () => ({ 'c-id': '706c6169-1dfd-8b72-82bb-3ad00a9928ca' }), getUrlToken: vi.fn(),
}))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => fixture.store }))
vi.mock('@/stores/main', () => ({ useMainStore: vi.fn() }))
vi.mock('@/lib/api/query', () => ({ initLazyQuery: vi.fn(), fileInfoGQL: '', tagRelationsGQL: '', tagsGQL: '' }))
vi.mock('@/hooks/files', () => ({ useRename: vi.fn() }))
vi.mock('@/hooks/media', () => ({ useDeleteMediaItem: vi.fn() }))
vi.mock('@/hooks/media-play-history', () => ({ useMediaPlayHistory: () => ({ restoreAndPlay: fixture.startVideo }) }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/components/DeleteFileConfirm.vue', () => ({ default: {} }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/lib/video-codec', () => ({ browserSupportsHevc: () => true, ensurePlayableVideoUrl: async (url: string) => ({ url, transcoded: false }) }))
import { createNativeResourceOwner } from '@/hooks/native-resource-url'
import { useLightboxNavigation } from '@/hooks/lightbox'
import { getFileId, getFileUrl } from '@/lib/api/file'
import { DataType } from '@/lib/data'

const players: Array<{ removeAttribute: ReturnType<typeof vi.fn>; load: ReturnType<typeof vi.fn> }> = []
const renderer = createRenderer<object, object>({
  insert: vi.fn(), remove: vi.fn(), createElement: tag => {
    if (tag !== 'video') return {}
    const player = { removeAttribute: vi.fn(), load: vi.fn() }
    players.push(player)
    return player
  }, createText: () => ({}), createComment: () => ({}),
  setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
})
let unmount: (() => void) | undefined
let nav: ReturnType<typeof useLightboxNavigation>
let caseId = 0
let id = 0
let status: { loading: boolean; loadError: boolean; dragging: boolean; gesturing: boolean }
const quality = ref<'fast' | 'original'>('original')
let loop = ref(false)
const images: { src: string; onload: (() => void) | null; onerror: (() => void) | null; removeAttribute: () => void }[] = []
const videos: any[] = []
const live = new Set<string>()
function source(index: number): ISource { return { path: `/images/${caseId}/${index}.png`, src: '', name: `${index}.png`, size: 4, durationMs: 0, updatedAt: 'version' } }
function mount(count = 100) {
  fixture.store = reactive({ urlTokenKey: new Uint8Array(32).fill(7), lightbox: { visible: true, index: -1, sources: Array.from({ length: count }, (_, i) => source(i)) } })
  const app = renderer.createApp(defineComponent({
    setup() {
      status = reactive({ loading: false, loadError: false, dragging: false, gesturing: false })
      loop = ref(false)
      nav = useLightboxNavigation(fixture.store, ref(0), ref(), reactive({}) as any,
        status, loop, vi.fn(), quality)
      return () => nav.videoLoad.value ? h('video', nav.videoLoad.value) : null
    },
  }))
  app.mount({}); unmount = () => app.unmount()
}
async function flush() { for (let i = 0; i < 16; i++) await nextTick() }
async function finishLoading() { status.loading = false; await flush() }

beforeEach(() => {
  quality.value = 'original'
  caseId++; id = 0; live.clear(); vi.clearAllMocks()
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', { fileIdMap: new Map() })
  players.length = 0; images.length = 0; videos.length = 0
  vi.stubGlobal('Image', class { src = ''; onload = null; onerror = null; constructor() { images.push(this) }; removeAttribute() { this.src = '' } })
  vi.stubGlobal('document', { createElement: () => {
    const listeners = new Map<string, () => void>()
    const video = { src: '', load: vi.fn(), listeners,
      removeAttribute: vi.fn(() => { video.src = '' }),
      addEventListener: vi.fn((event: string, listener: () => void) => listeners.set(event, listener)),
      removeEventListener: vi.fn((event: string) => listeners.delete(event)),
    }
    videos.push(video); return video
  } })
  fixture.invoke.mockImplementation(async (command: string, args: any) => {
    if (command === 'native_resource_open') {
      const resourceId = String(++id); live.add(resourceId)
      return { id: resourceId, url: `plain-resource://file/${resourceId}`, name: args.path, mime: args.path.endsWith('.mp4') ? 'video/mp4' : args.path.endsWith('.mp3') ? 'audio/mpeg' : 'image/png', size: 4, inlineAllowed: true }
    }
    if (command === 'native_resource_close') live.delete(args.id)
    return true
  })
})
afterEach(() => { unmount?.(); unmount = undefined; vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('keeps only current and actual neighbour handles while browsing, then releases them on close', async () => {
  mount()
  for (let index = 0; index < 100; index++) {
    await nav.changeIndex(index); await flush()
    await finishLoading()
    expect(live.size).toBeLessThanOrEqual(3)
  }
  nav.closeDialog(); await flush()
  expect(live.size).toBe(0)
})

it('releases handles when the component unmounts without closing the dialog first', async () => {
  mount(4); await nav.changeIndex(0); await flush()
  expect(live.size).toBeGreaterThan(0)
  unmount?.(); unmount = undefined; await flush()
  expect(live.size).toBe(0)
})

it('reopens evicted sources instead of using retired source and playback URLs', async () => {
  mount(20); await nav.changeIndex(0); await flush()
  const first = fixture.store.lightbox.sources[0]
  const originalUrl = first.src
  await nav.changeIndex(10); await flush()
  expect(first.src).toBe('')
  await nav.changeIndex(0); await flush()
  expect(first.src).not.toBe(originalUrl)
  expect(live.size).toBeLessThanOrEqual(4)
  expect(images.filter(image => image.src === '').every(image => image.onload === null)).toBe(true)
})

it('retires the old source list even when the replacement has the same index', async () => {
  mount(4)
  fixture.store.lightbox.index = 0; await flush()
  await finishLoading()
  const old = fixture.store.lightbox.sources
  expect(live.size).toBe(2)
  fixture.store.lightbox = { visible: true, index: 0, sources: [source(100)] }
  await flush()
  expect(old.every((item: ISource) => !item.src)).toBe(true)
  expect(live.size).toBe(1)
})

it('closes a late native open after the lightbox is dismissed without assigning its URL', async () => {
  mount(1)
  const invoke = fixture.invoke.getMockImplementation()!
  let finish!: () => void
  fixture.invoke.mockImplementation((command: string, args: any) => command === 'native_resource_open'
    ? new Promise(resolve => { finish = () => resolve(invoke(command, args)) }) : invoke(command, args))
  const changing = nav.changeIndex(0); await flush()
  expect(finish).toBeDefined()
  nav.closeDialog(); finish(); await changing; await flush()
  expect(fixture.store.lightbox.sources[0].src).toBe('')
  expect(live.size).toBe(0)
  expect(status.loadError).toBe(false)
})

it('does not release another consumer of the current native source', async () => {
  mount(1)
  const item = fixture.store.lightbox.sources[0]
  const other = createNativeResourceOwner()
  const url = await other.url(item.path, item.size, '&v=version')
  await nav.changeIndex(0); await flush()
  expect(item.src).toBe(url)
  nav.closeDialog(); await flush()
  expect(live.size).toBe(1)
  expect(await other.url(item.path, item.size, '&v=version')).toBe(url)
  await other.dispose()
  expect(live.size).toBe(0)
})

it('retains an already opened popup source until both consumers are disposed', async () => {
  mount(1)
  const item = fixture.store.lightbox.sources[0]
  const popup = createNativeResourceOwner()
  item.src = await popup.url(item.path)
  await nav.changeIndex(0); await flush()
  await popup.dispose()
  expect(live.size).toBe(1)
  nav.closeDialog(); await flush()
  expect(live.size).toBe(0)
})

it('deduplicates looping neighbours and does not open audio solely for preloading', async () => {
  mount(2); loop.value = true
  fixture.store.lightbox.sources[1] = { ...source(1), path: '/other.mp3', name: 'other.mp3' }
  await nav.changeIndex(0); await flush()
  expect(live.size).toBe(1)
  expect(fixture.store.lightbox.sources[1].src).toBe('')
  fixture.store.lightbox.sources[1] = source(1)
  await nav.changeIndex(0); await flush()
  await finishLoading()
  expect(live.size).toBe(2)
})

it('loads the selected Web image before preloading the immediate neighbours', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  quality.value = 'fast'
  mount(5)
  for (const [index, item] of fixture.store.lightbox.sources.entries()) {
    item.src = `http://device.invalid/fs?id=${index}&action=PREVIEW`
  }

  fixture.store.lightbox.index = 2
  await flush()
  expect(nav.imgSrc.value).toContain('?id=2&action=PREVIEW&size=LG')
  expect(status.loading).toBe(true)
  expect(images).toHaveLength(0)

  await finishLoading()
  expect(images.map(image => new URL(image.src).searchParams.get('id'))).toEqual(['3', '1'])

  quality.value = 'original'
  await flush()
  expect(images).toHaveLength(2)
  expect(images.every(image => image.src === '')).toBe(true)
  expect(status.loading).toBe(true)
  await finishLoading()
  expect(images.slice(2).map(image => new URL(image.src).searchParams.get('id'))).toEqual(['3', '1'])
  expect(images.slice(2).every(image => !new URL(image.src).searchParams.has('size'))).toBe(true)
})

it('keeps an already opened neighbour when swiping back before the next image loads', async () => {
  mount(5)
  await nav.changeIndex(2)
  await flush()
  await finishLoading()
  const previous = fixture.store.lightbox.sources[2]
  const url = previous.src

  await nav.changeIndex(3)
  await flush()
  expect(status.loading).toBe(true)
  expect(previous.src).toBe(url)

  await nav.changeIndex(2)
  await flush()
  expect(nav.imgSrc.value).toBe(url)
  expect(fixture.invoke.mock.calls.filter(([command, args]) =>
    command === 'native_resource_open' && args.path === previous.path,
  )).toHaveLength(1)
})

it('preloads adjacent images after playback starts without opening another video stream', async () => {
  mount(3)
  fixture.store.lightbox.sources[0] = { ...source(0), path: '/previous.mp4', name: 'previous.mp4' }
  fixture.store.lightbox.sources[1] = { ...source(1), path: '/playing.mp4', name: 'playing.mp4' }
  await nav.changeIndex(1); await flush()
  expect(live.size).toBe(0)
  await finishLoading()
  expect(images).toHaveLength(1)
  expect(videos).toHaveLength(0)
  expect(fixture.store.lightbox.sources[0].src).toBe('')
  nav.closeDialog(); await flush()
  expect(live.size).toBe(0)
  expect(images.every(image => image.src === '' && image.onload === null)).toBe(true)
})

it('does not start deferred video neighbours after a close', async () => {
  mount(3)
  fixture.store.lightbox.sources[0] = { ...source(0), path: '/current.mp4', name: 'current.mp4' }
  await nav.changeIndex(0); await flush()
  nav.closeDialog(); status.loading = false; await flush()
  expect(live.size).toBe(0)
  expect(fixture.invoke.mock.calls.filter(([command]) => command === 'native_resource_open')).toHaveLength(1)
})

it('retries a failed neighbour preload on the first navigation after recovery', async () => {
  mount(3)
  const neighbour = fixture.store.lightbox.sources[1]
  const invoke = fixture.invoke.getMockImplementation()!
  let unavailable = true
  fixture.invoke.mockImplementation((command: string, args: any) => command === 'native_resource_open' && args.path === neighbour.path && unavailable
    ? Promise.reject(new Error('temporarily unavailable')) : invoke(command, args))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await nav.changeIndex(0); await flush()
  await finishLoading()
  expect(neighbour.src).toBe('')
  unavailable = false
  await nav.changeIndex(1); await flush()
  expect(fixture.invoke.mock.calls.filter(([command, args]) => command === 'native_resource_open' && args.path === neighbour.path)).toHaveLength(2)
  expect(neighbour.src).toMatch(/^plain-resource:/)
  expect(status.loadError).toBe(false)
})

it('does not discard a newer binding when an evicted preload fails late', async () => {
  mount(20)
  const neighbour = fixture.store.lightbox.sources[1]
  const invoke = fixture.invoke.getMockImplementation()!
  let rejectOld: ((error: Error) => void) | undefined
  fixture.invoke.mockImplementation((command: string, args: any) => {
    if (command === 'native_resource_open' && args.path === neighbour.path && !rejectOld) {
      return new Promise((_, reject) => { rejectOld = reject })
    }
    return invoke(command, args)
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await nav.changeIndex(0); await flush()
  await finishLoading()
  expect(rejectOld).toBeDefined()
  await nav.changeIndex(10); await flush()
  await nav.changeIndex(0); await flush()
  await finishLoading()
  const renewedUrl = neighbour.src
  expect(renewedUrl).toMatch(/^plain-resource:/)
  rejectOld!(new Error('old request failed'))
  await flush()
  await nav.changeIndex(1); await flush()
  expect(neighbour.src).toBe(renewedUrl)
  expect(status.loadError).toBe(false)
  expect(fixture.invoke.mock.calls.filter(([command, args]) => command === 'native_resource_open' && args.path === neighbour.path)).toHaveLength(2)
})

it('switches the displayed native image between preview and original on the current slide', async () => {
  mount(1)
  fixture.store.lightbox.index = 0
  await flush()
  const original = fixture.store.lightbox.sources[0].src
  quality.value = 'fast'
  await flush()
  const previews = fixture.invoke.mock.calls.filter(([command, args]) => command === 'native_resource_open' && args.thumbnail === 'LG')
  expect(previews).toHaveLength(1)
  expect(nav.imgSrc.value).toMatch(/^plain-resource:/)
  expect(nav.imgSrc.value).not.toBe(original)
  quality.value = 'original'
  await flush()
  expect(nav.imgSrc.value).toBe(original)
  nav.closeDialog()
  await flush()
  expect(live.size).toBe(0)
})

it.each(['original', 'fast'] as const)('reopens the moved local image in %s quality even when the media ID stays the same', async mode => {
  quality.value = mode
  mount(1)
  const item = fixture.store.lightbox.sources[0]
  const id = 'photo'
  const fileId = getFileId(fixture.store.urlTokenKey, item.path, id)
  Object.assign(item, { type: DataType.IMAGE, fileId, src: getFileUrl(fileId), data: { id, path: item.path, bucketId: 'old' } })
  await nav.changeIndex(0); await flush()
  await finishLoading()
  let oldUrl = nav.imgSrc.value

  for (const bucketId of ['Trips', 'Family']) {
    const path = `/images/${bucketId}/0.png`
    await nav.reloadMovedSource(item, { sourceId: id, id, path, bucketId }); await flush()
    expect(item.path).toBe(path)
    expect(item.data.bucketId).toBe(bucketId)
    expect(nav.imgSrc.value).toMatch(/^plain-resource:/)
    expect(nav.imgSrc.value).not.toBe(oldUrl)
    oldUrl = nav.imgSrc.value
    expect(fixture.invoke.mock.calls).toContainEqual(['native_resource_open', expect.objectContaining({ path, thumbnail: mode === 'fast' ? 'LG' : undefined })])
    expect(status.loadError).toBe(false)
    await finishLoading()
  }
  nav.closeDialog(); await flush()
  expect(live.size).toBe(0)
})

it('keeps the original visible when a previous quality selection finishes late', async () => {
  mount(1)
  fixture.store.lightbox.index = 0
  await flush()
  const original = fixture.store.lightbox.sources[0].src
  const invoke = fixture.invoke.getMockImplementation()!
  let finish!: () => void
  fixture.invoke.mockImplementation((command: string, args: any) => command === 'native_resource_open' && args.thumbnail === 'LG'
    ? new Promise(resolve => { finish = () => resolve(invoke(command, args)) }) : invoke(command, args))
  quality.value = 'fast'
  await flush()
  quality.value = 'original'
  await flush()
  finish()
  await flush()
  expect(nav.imgSrc.value).toBe(original)
})

it('advances through pending video opens and retires obsolete metadata on close and revisit', async () => {
  mount(3)
  for (const [i, source] of fixture.store.lightbox.sources.entries()) {
    Object.assign(source, { path: `/movie/${i}.mp4`, name: `${i}.mp4` })
  }
  await nav.changeIndex(0)
  const first = nav.videoLoad.value!
  const oldVideo = { pause: vi.fn() }
  first.onLoadedmetadata({ currentTarget: oldVideo } as unknown as Event)
  nav.onNext()
  nav.onNext()
  await flush()
  expect(fixture.startVideo).toHaveBeenCalledTimes(3)
  expect(oldVideo.pause).toHaveBeenCalledOnce()
  expect(fixture.startVideo.mock.calls.map(call => call[2]())).toEqual([false, false, true])
  const selected = fixture.store.lightbox.sources[2]
  expect(selected.playbackUrl).toBeTruthy()
  const third = nav.videoLoad.value!
  await nav.changeIndex(0)
  first.onLoadedmetadata({ currentTarget: oldVideo } as unknown as Event)
  third.onLoadedmetadata({ currentTarget: oldVideo } as unknown as Event)
  nav.closeDialog()
  await expect(fixture.startVideo.mock.calls[3]![0]).resolves.toBeUndefined()
  expect(fixture.startVideo.mock.calls.every(call => !call[2]())).toBe(true)
})

it('cancels each mounted video request on navigation and close, even before metadata arrives', async () => {
  mount(2)
  for (const [i, item] of fixture.store.lightbox.sources.entries()) Object.assign(item, { path: `/movie/${i}.mp4`, name: `${i}.mp4` })
  await nav.changeIndex(0); await flush()
  await nav.changeIndex(1); await flush()
  nav.closeDialog(); await flush()
  expect(players).toHaveLength(2)
  for (const player of players) {
    expect(player.removeAttribute).toHaveBeenCalledWith('src')
    expect(player.load).toHaveBeenCalledOnce()
  }
})

it.each(['standard', 'webkit', 'inline'])('closes the video preview in %s presentation mode', async mode => {
  mount(1)
  Object.assign(fixture.store.lightbox.sources[0], { src: '/movie.mp4', name: 'movie.mp4' })
  await nav.changeIndex(0); await flush()
  const player = Object.assign(players[0]!, { pause: vi.fn(), webkitPresentationMode: mode === 'webkit' ? 'picture-in-picture' : 'inline' })
  const load = nav.videoLoad.value!
  load.onLoadedmetadata({ currentTarget: player } as unknown as Event)
  Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: mode === 'standard' ? player : null })
  nav.closeDialog(); await flush()
  expect(fixture.store.lightbox.visible).toBe(false)
  if (mode !== 'inline') {
    expect(player.pause).not.toHaveBeenCalled()
    expect(player.load).not.toHaveBeenCalled()
    expect(nav.videoLoad.value?.key).toBe(load.key)
    expect(fixture.startVideo.mock.calls[0]![2]()).toBe(true)
    Object.defineProperty(document, 'pictureInPictureElement', { value: null })
    if (mode === 'webkit') {
      player.webkitPresentationMode = 'inline'
      load.onWebkitpresentationmodechanged()
    } else load.onLeavepictureinpicture()
    await flush()
  }
  expect(player.pause).toHaveBeenCalledOnce()
  expect(player.load).toHaveBeenCalledOnce()
  expect(nav.videoLoad.value).toBeUndefined()
})
