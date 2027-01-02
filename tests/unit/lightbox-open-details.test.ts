import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, provide, reactive, ref, type FunctionalComponent } from 'vue'
import { createMemoryHistory, createRouter, routeLocationKey, routerKey, type Router } from 'vue-router'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import VideosView from '@/views/videos/VideosView.vue'
import MediaGridItem from '@/components/media/MediaGridItem.vue'
import LightboxHeader from '@/components/lightbox/LightboxHeader.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import Lightbox from '@/components/lightbox/lightbox.vue'
import LightboxFileActionButtons from '@/components/lightbox/LightboxFileActionButtons.vue'
import DeleteConfirmPopup from '@/components/base/DeleteConfirmPopup.vue'
import VDropdownMenu from '@/components/base/VDropdownMenu.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import type { ISource } from '@/components/lightbox/types'
import { mediaFileName } from '@/lib/media/file-name'
import { useOpenMedia } from '@/hooks/open-media'
import { useLightboxRoute } from '@/hooks/lightbox-route'
import emitter from '@/plugins/eventbus'
import { filePathFromResourceId, resourceId } from '@/lib/api/resource-link'
import { DataType } from '@/lib/data'
import { gqlFetch } from '@/lib/api/gql-client'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/lib/device/client-id', () => ({ getDesktopClientId: () => 'fixture' }))
const key = new Uint8Array(32).fill(4)
const movie = resourceId(key, { mode: 'c', id: 'fixture' }, { type: 'MEDIA', id: 'movie' })
const fixture = vi.hoisted(() => ({ store: undefined as any, main: undefined as any, resolveFileUrlByPath: vi.fn(), respondVideos: undefined as any, playableVideoUrl: vi.fn(), useRealDetailQueries: false }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => fixture.store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => fixture.main }))
vi.mock('@/lib/api/api', () => ({ getApiHeaders: () => ({ 'c-id': 'fixture' }), getProxyUrl: (path: string) => path }))
vi.mock('@/lib/api/file', async importOriginal => {
  const file = await importOriginal<typeof import('@/lib/api/file')>()
  return {
    ...file, resolveFileUrlByPath: fixture.resolveFileUrlByPath, download: vi.fn(),
    getFileId: (key: Uint8Array, path: string, id?: string) => id === 'movie' ? movie : file.getFileId(key, path, id),
  }
})
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@/lib/api/query', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api/query')>()
  return { initLazyQuery: (params: any) => {
    if (params.document === 'videos') fixture.respondVideos = params.handle
    if (fixture.useRealDetailQueries && params.document !== 'videos') return actual.initLazyQuery(params)
    return { loading: ref(false), fetch: vi.fn() }
  }, videosGQL: 'videos', mediaPlayHistoryGQL: 'history', fileInfoGQL: 'fileInfo', tagRelationsGQL: 'tagRelations', tagsGQL: 'tags' }
})
vi.mock('@/lib/video-codec', () => ({ ensurePlayableVideoUrl: fixture.playableVideoUrl }))
vi.mock('@/hooks/media-selection', () => ({ useMediaSelectionActions: () => ({}) }))
vi.mock('@/hooks/media-download', () => ({ useMediaDownload: () => ({}) }))
vi.mock('@/hooks/media-page-upload', () => ({ useMediaPageUpload: () => ({}) }))
vi.mock('@/hooks/media', async importOriginal => ({ ...(await importOriginal<object>()), useBuckets: () => ({}) }))
vi.mock('@/hooks/media-facets', () => ({ useMediaFacets: () => ({ videos: { tags: ref([]), buckets: ref([]) } }) }))
vi.mock('@/hooks/media-route', () => ({ useMediaRoute: (dataType: string) => ({ dataType, page: ref(1), limit: ref(2), q: ref(''), filter: {}, onQueryChange: vi.fn() }) }))
vi.mock('@/hooks/media-updates', () => ({ useMediaUpdates: vi.fn() }))
vi.mock('@/components/media/MediaToolbar.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/media/MediaThumbnail.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: { render: () => null } }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: vi.fn() }))
vi.mock('@/hooks/files', () => ({ useRename: () => ({}) }))
vi.mock('@/hooks/media-play-history', () => ({ useMediaPlayHistory: () => ({ restoreAndPlay: vi.fn(async () => undefined) }) }))
vi.mock('@/hooks/native-resource-url', () => ({ createNativeResourceOwner: () => ({ dispose: vi.fn() }), isNativeResourceUrl: () => false }))
vi.mock('@/lib/api/tauri-window', () => ({ openMediaInWindow: vi.fn(), openImageEditor: vi.fn() }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/components/DirectoryPickerModal.vue', () => ({ default: {} }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/components/lightbox/LightboxMoveToFolders.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn(), promptModal: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

clientTemplate(VideosView, 'src/views/videos/VideosView.vue')
clientTemplate(MediaGridItem, 'src/components/media/MediaGridItem.vue')
clientTemplate(LightboxHeader, 'src/components/lightbox/LightboxHeader.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
clientTemplate(Lightbox, 'src/components/lightbox/lightbox.vue')
clientTemplate(LightboxFileActionButtons, 'src/components/lightbox/LightboxFileActionButtons.vue')
clientTemplate(DeleteConfirmPopup, 'src/components/base/DeleteConfirmPopup.vue')
clientTemplate(VDropdownMenu, 'src/components/base/VDropdownMenu.vue')
clientTemplate(VFilledButton, 'src/components/base/VFilledButton.vue')
clientTemplate(VOutlinedButton, 'src/components/base/VOutlinedButton.vue')

afterEach(() => {
  fixture.useRealDetailQueries = false
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mountLightbox(phone: boolean, tablet: boolean, components: Record<string, unknown> = {}, router?: Router) {
  vi.stubGlobal('__IS_TAURI__', false)
  setActivePinia(createPinia())
  fixture.store = defineStore('test-temp', { state: () => ({
    lightbox: { visible: false, sources: [] as ISource[], index: -1, readOnly: false },
    counter: {}, app: { appDir: '/fixture' },
    urlTokenKey: null,
  }) })()
  fixture.main = defineStore('test-main', { state: () => ({ lightboxInfoVisible: true, imageViewQuality: 'fast', videoSortBy: 'NAME_ASC', videosCardView: false, videosGroupBy: '', videosScrollPaging: false }) })()
  vi.stubGlobal('window', { getSelection: () => null, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  const detailSources = vi.fn()
  const detailInfo = vi.fn()
  const Details: FunctionalComponent<{ current?: ISource; fileInfo?: unknown }> = props => {
    detailSources(props.current?.path)
    detailInfo(props.fileInfo)
    return null
  }
  Details.props = ['current', 'fileInfo']
  const Empty = { render: () => null }
  const Sheet: FunctionalComponent = (_, { slots }) => h('div', [slots.default?.(), slots.footer?.()])
  const Routed = defineComponent({ setup() {
    useLightboxRoute()
    return () => [h(KeepAlive, null, () => router?.currentRoute.value.path === '/videos' ? h(VideosView) : h(Empty)), h(Lightbox)]
  } })
  const Shell = defineComponent({
    setup() {
      provide('compactLayout', ref(phone))
      provide('isPhone', phone)
      provide('isTablet', tablet)
      if (router) {
        provide(routerKey, router)
        provide(routeLocationKey, {
          ...router.currentRoute.value,
          get path() { return router.currentRoute.value.path },
          get meta() { return router.currentRoute.value.meta },
          get query() { return router.currentRoute.value.query },
        })
      }
      return () => router ? h(Routed) : h(Lightbox)
    },
  })
  const view = renderView(Shell, {}, {
    DownloadButton: Empty, VIconButton, LightboxThumbnails: Empty, LightboxHeader: Empty, LightboxInfo: Details, LightboxFileDetails: Details, LightboxFileTags: Empty,
    ItemTags: Empty, BulkTagDropdown: Empty, MediaListItem: Empty, ImageVideoListSkeleton: Empty, VPagination: Empty, VCheckbox: Empty, VCheckCircle: Empty, BottomSheet: Sheet, VCircularProgress: Empty, LightboxQualityDropdown: Empty, LightboxFileActionButtons: Empty,
    ...components,
  })
  return { ...view, detailSources, detailInfo }
}

it('navigates photos in both directions without moving the pointer', async () => {
  vi.stubGlobal('Image', class { removeAttribute() {} })
  const view = mountLightbox(false, false)
  fixture.main.imageViewQuality = 'original'
  const sources = [0, 1, 2].map(id => ({ name: id + '.png', path: '/' + id + '.png', src: '/' + id + '.png', size: 1, durationMs: 0 }))
  try {
    useOpenMedia().open(0, sources)
    await flush()
    for (const [direction, index] of [['next', 1], ['next', 2], ['prev', 1]] as const) {
      click(nodes(view.portal).find(node => node.props.class === `btn-${direction}`)!)
      await flush()
      expect(nodes(view.portal).find(node => node.tag === 'img')?.props.src).toBe(sources[index].src)
    }
  } finally {
    view.unmount()
  }
})

it('loads the next page at the end of the loaded window instead of wrapping to the first image', async () => {
  vi.stubGlobal('Image', class { removeAttribute() {} })
  const view = mountLightbox(false, false)
  fixture.main.imageViewQuality = 'original'
  const source = (id: number) => ({ name: id + '.png', path: '/' + id + '.png', src: '/' + id + '.png', size: 1, durationMs: 0 })
  const loadMore = vi.fn(() => true)
  const image = () => nodes(view.portal).find(node => node.tag === 'img')
  const next = () => click(nodes(view.portal).find(node => node.props.class === 'btn-next')!)
  try {
    useOpenMedia().open(0, [source(0), source(1)])
    await flush()
    fixture.store.lightbox.onLoadMore = loadMore

    // Moving to the last loaded image asks the list for the next page.
    next()
    await flush()
    expect(image()?.props.src).toBe('/1.png')
    expect(loadMore).toHaveBeenCalled()

    // Clicking past the last loaded image waits for the next page instead of jumping to the first image.
    next()
    await flush()
    expect(image()?.props.src).toBe('/1.png')

    fixture.store.lightbox.sources.push(source(2))
    next()
    await flush()
    expect(image()?.props.src).toBe('/2.png')

    // Once the list is complete, the loop wraps back to the first image.
    loadMore.mockReturnValue(false)
    next()
    await flush()
    expect(image()?.props.src).toBe('/0.png')
  } finally {
    view.unmount()
  }
})

it.each([
  { phone: false, tablet: false, label: 'desktop' },
  { phone: true, tablet: false, label: 'phone' },
  { phone: false, tablet: true, label: 'tablet' },
])('waits for the media source before rendering $label details', async ({ phone, tablet }) => {
  const view = mountLightbox(phone, tablet)
  try {
    const source: ISource = { path: '/fixture/track.mp3', name: 'track.mp3', src: '', size: 1, durationMs: 0 }
    let complete!: (url: string) => void
    fixture.resolveFileUrlByPath.mockReturnValueOnce(new Promise<string>(resolve => { complete = resolve }))

    useOpenMedia().open(0, [source])
    await flush()
    expect(fixture.store.lightbox.visible).toBe(true)
    expect(view.detailSources).not.toHaveBeenCalled()

    complete('/fixture/stream.mp3')
    await flush()
    expect(view.detailSources).toHaveBeenCalledWith('/fixture/track.mp3')
  } finally {
    view.unmount()
  }
})

it.each([
  { action: 'delete', operation: 'deleteMediaItems', index: 0, affectedCount: 1, selected: 1 },
  { action: 'delete', operation: 'deleteMediaItems', index: 1, affectedCount: 1, selected: undefined },
  { action: 'delete', operation: 'deleteMediaItems', index: 0, affectedCount: 0, selected: 0 },
  { action: 'move_to_trash', operation: 'trashMediaItems', index: 1, affectedCount: 1, selected: 0 },
])('updates the preview after $operation on item $index with $affectedCount affected items', async ({ action, operation, index, affectedCount, selected }) => {
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), getElementById: vi.fn(), querySelector: vi.fn() })
  vi.stubGlobal('Image', class { removeAttribute() {} })
  const view = mountLightbox(true, false, { LightboxFileActionButtons, DeleteConfirmPopup, VDropdownMenu, VFilledButton, VOutlinedButton })
  fixture.main.imageViewQuality = 'original'
  const sources = [0, 1].map(id => {
    const name = `${id}.png`
    const path = `/fixture/${name}`
    return { name, path, src: path, size: 1, durationMs: 0, type: DataType.IMAGE, data: { id: String(id), name, path }, trashed: action === 'delete' } satisfies ISource
  })
  const button = (label: string) => nodes(view.portal).find(node => node.tag === 'button' && content(node).trim() === label)!
  const image = () => nodes(view.portal).find(node => node.tag === 'img')
  try {
    useOpenMedia().open(index, sources)
    await flush()
    expect(image()?.props.src).toBe(sources[index].path)
    vi.mocked(gqlFetch).mockResolvedValueOnce({ data: { [operation]: { affectedCount } } })
    click(button(action))
    if (action === 'delete') {
      await flush()
      click(button('confirm'))
    }
    await flush()
    expect(gqlFetch).toHaveBeenLastCalledWith(expect.stringContaining(`mutation ${operation}`), { type: DataType.IMAGE, query: `ids:${index}` }, { dedupe: false })
    expect(fixture.store.lightbox.visible).toBe(selected !== undefined)
    expect(image()?.props.src).toBe(selected === undefined ? undefined : `/fixture/${selected}.png`)
    expect(fixture.store.lightbox.sources.map((source: ISource) => source.name)).toEqual(affectedCount ? [`${1 - index}.png`] : ['0.png', '1.png'])
  } finally {
    view.unmount()
  }
})

it('keeps the old frame until the next image or video is ready and cancels the previous stream before the next frame arrives', async () => {
  vi.stubGlobal('Image', class { removeAttribute() {} })
  const view = mountLightbox(false, false)
  fixture.main.imageViewQuality = 'original'
  const media = (src: string) => nodes(view.portal).find(node => node.props.src === src)!
  const layer = (src: string) => media(src).parent!.parent!
  const loading = () => nodes(view.portal).some(node => node.props.class === 'loading')
  const finish = async (src: string) => {
    const frame = layer(src)
    fire(frame, 'onAnimationend', { target: frame, currentTarget: frame })
    await flush()
  }
  const next = async () => {
    click(nodes(view.portal).find(node => node.props.class === 'btn-next')!)
    await flush()
  }
  const readyVideo = async (src: string) => {
    const player = Object.assign(media(src), { pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() })
    fire(player, 'onLoadedmetadata', { currentTarget: player })
    fire(player, 'onLoadeddata', { currentTarget: player })
    await flush()
    return player
  }

  try {
    useOpenMedia().open(0, ['/a.png', '/first.mp4', '/second.mp4', '/b.png'].map(src => ({
      name: src.slice(1), path: src, src, size: 1, durationMs: src.endsWith('.mp4') ? 1000 : 0,
      playbackUrl: src.endsWith('.mp4') ? src : undefined,
    })))
    await flush()
    fire(media('/a.png'), 'onLoad', { currentTarget: media('/a.png') })
    await flush()

    await next()
    expect(layer('/a.png').style.display).toBe('')
    expect(layer('/first.mp4').style.display).toBe('none')
    expect(loading()).toBe(true)
    const first = await readyVideo('/first.mp4')
    expect(loading()).toBe(false)
    expect(layer('/first.mp4').props.class).toContain('is-entering')
    await finish('/first.mp4')
    expect(media('/a.png')).toBeUndefined()

    const drawImage = vi.fn()
    const still = Object.assign(nodes(view.portal).find(node => node.tag === 'canvas')!, {
      getContext: () => ({ drawImage }),
    })
    Object.assign(still.style, { setProperty: vi.fn() })
    Object.assign(first, { previousElementSibling: still, videoWidth: 1920, videoHeight: 1080 })
    await next()
    expect(drawImage).toHaveBeenCalledOnce()
    expect(still).toMatchObject({ width: 1920, height: 1080 })
    expect(first.pause).toHaveBeenCalledOnce()
    expect(first.removeAttribute).toHaveBeenCalledWith('src')
    expect(first.load).toHaveBeenCalledOnce()
    expect(media('/first.mp4')).toBeUndefined()
    expect(still.style.display).toBe('')
    expect(layer('/second.mp4').style.display).toBe('none')
    expect(loading()).toBe(true)
    const second = await readyVideo('/second.mp4')
    expect(loading()).toBe(false)
    expect(layer('/second.mp4').props.class).toContain('is-entering')
    await finish('/second.mp4')
    expect(first.load).toHaveBeenCalledOnce()

    await next()
    expect(second.pause).toHaveBeenCalledOnce()
    expect(second.load).toHaveBeenCalledOnce()
    expect(media('/second.mp4')).toBeUndefined()
    expect(layer('/b.png').style.display).toBe('none')
    fire(media('/b.png'), 'onLoad', { currentTarget: media('/b.png') })
    await flush()
    expect(layer('/b.png').props.class).toContain('is-entering')
    await finish('/b.png')
    expect(second.load).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
  }
})

it.each(['close', 'replace'])('keeps the video while minimizing and restoring, then unloads it on %s', async action => {
  vi.stubGlobal('__IS_TAURI__', false)
  const view = mountLightbox(false, false, { LightboxHeader })
  const video = () => nodes(view.portal).find(node => node.tag === 'video')
  const button = (label: string) => nodes(view.portal).find(node => node.props['aria-label'] === label)!
  try {
    useOpenMedia().open(0, [{ name: 'movie.mp4', path: '/movie.mp4', src: '/movie.mp4', playbackUrl: '/movie.mp4', size: 1, durationMs: 1000 }])
    await flush()
    const player = Object.assign(video()!, { removeAttribute: vi.fn(), load: vi.fn() })
    click(button('mini_player'))
    await flush()
    expect(nodes(view.portal).some(node => node.props.class === 'mini-player')).toBe(true)
    expect(video()).toBe(player)
    click(button('return_to_preview'))
    await flush()
    expect(nodes(view.portal).some(node => node.props.class === 'lightbox')).toBe(true)
    expect(video()).toBe(player)
    expect(player.load).not.toHaveBeenCalled()
    click(button('mini_player'))
    await flush()
    if (action === 'close') click(button('close'))
    else useOpenMedia().open(0, [{ name: 'photo.png', path: '/photo.png', src: '/photo.png', size: 1, durationMs: 0 }])
    await flush()
    expect(nodes(view.portal).some(node => node.props.class === 'lightbox')).toBe(action === 'replace')
    expect(video()).toBeUndefined()
    expect(player.load).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
  }
})

it('loads video details only for the open panel and ignores a previous selection response', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.useFakeTimers()
  fixture.useRealDetailQueries = true
  const view = mountLightbox(false, false, { LightboxHeader })
  fixture.main.lightboxInfoVisible = false
  const sources = ['first.mov', 'second.mp4'].map((name, index) => ({
    name, path: '/' + name, src: '/' + name, playbackUrl: '/' + name, size: 1, durationMs: 1000,
    type: DataType.VIDEO, data: { id: String(index), name, path: '/' + name },
  } satisfies ISource))
  const query = vi.mocked(gqlFetch)
  let resolveFirst!: (value: any) => void
  query.mockClear().mockImplementation(async (document, variables) => {
    if (document === 'fileInfo' && variables?.path === '/first.mov') return new Promise(resolve => { resolveFirst = resolve })
    return { data: { fileInfo: { path: variables?.path }, tags: [], tagRelations: [] } }
  })
  const find = (cssClass: string) => nodes(view.portal).find(node => String(node.props.class ?? '').split(' ').includes(cssClass))!
  async function settle() {
    await flush()
    await vi.advanceTimersByTimeAsync(0)
    await flush()
    const player = nodes(view.portal).find(node => node.tag === 'video')
    if (player) Object.assign(player, { removeAttribute: vi.fn(), load: vi.fn() })
    return player
  }
  try {
    useOpenMedia().open(0, sources)
    expect((await settle())?.props.src).toBe('/first.mov')
    expect(query).not.toHaveBeenCalled()

    click(find('info-btn'))
    await settle()
    expect(query.mock.calls.map(([document, variables]) => [document, variables])).toEqual(expect.arrayContaining([
      ['fileInfo', { path: '/first.mov' }], ['tagRelations', { type: 'VIDEO', keys: ['0'] }], ['tags', { type: 'VIDEO' }],
    ]))
    expect(query).toHaveBeenCalledTimes(3)

    click(find('btn-next'))
    expect((await settle())?.props.src).toBe('/second.mp4')
    expect(query.mock.calls.slice(3).map(([document, variables]) => [document, variables])).toEqual(expect.arrayContaining([
      ['fileInfo', { path: '/second.mp4' }], ['tagRelations', { type: 'VIDEO', keys: ['1'] }],
    ]))
    expect(query).toHaveBeenCalledTimes(5)
    expect(view.detailInfo).toHaveBeenLastCalledWith({ path: '/second.mp4' })
    resolveFirst({ data: { fileInfo: { path: '/first.mov' } } })
    await settle()
    expect(view.detailInfo).toHaveBeenLastCalledWith({ path: '/second.mp4' })

    click(find('info-btn'))
    click(find('btn-prev'))
    expect((await settle())?.props.src).toBe('/first.mov')
    expect(query).toHaveBeenCalledTimes(5)
  } finally {
    view.unmount()
    query.mockReset()
  }
})


it('exposes both image qualities for a PhotoKit gallery item without a path extension', async () => {
  vi.stubGlobal('Image', class { removeAttribute() {} })
  const Quality: FunctionalComponent = (_, { emit }) => h('button', {
    id: 'switch-quality',
    onClick: () => emit('update:modelValue', 'original'),
  }, 'Original')
  const view = mountLightbox(true, false, { LightboxQualityDropdown: Quality })
  const item = { path: 'ph://synthetic-asset/L0/001', title: 'photo.jpg' }
  const src = '/fixture/file?action=preview'
  const image = () => nodes(view.portal).find(node => node.tag === 'img')
  try {
    useOpenMedia().open(0, [{ name: mediaFileName(item), path: item.path, src, size: 0, durationMs: 0, type: DataType.IMAGE }])
    await flush()
    const quality = nodes(view.portal).find(node => node.props.id === 'switch-quality')
    expect(quality).toBeDefined()
    expect(image()?.props.src).toBe(src + '&size=LG')
    click(quality!)
    await flush()
    expect(image()?.props.src).toBe(src)
  } finally {
    view.unmount()
  }
})


it('keeps an extensionless PhotoKit video mounted when navigating away from Videos in mini mode', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  fixture.playableVideoUrl.mockResolvedValueOnce({ url: '/fixture/movie-stream', transcoded: false })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/videos', component: VideosView, meta: { group: 'videos' } },
    { path: '/files', component: { render: () => null } },
  ] })
  await router.push('/videos')
  const view = mountLightbox(false, false, { LightboxHeader }, router)
  fixture.store.urlTokenKey = key
  const item = {
    id: 'movie', path: 'ph://synthetic-asset/L0/001', title: 'movie.mov', size: 1000,
    durationMs: 4000, tags: [], updatedAt: '2026-01-01T00:00:00Z',
  }
  try {
    const query = vi.mocked(gqlFetch).mockClear()
    let reply!: (result: any) => void
    query.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
    await fixture.respondVideos({ videos: [item, { ...item, id: 'second' }], videoCount: 2 }, '')
    await flush()
    expect(query).toHaveBeenCalledExactlyOnceWith('history', { query: 'type:VIDEO ids:"movie,second"', offset: 0, limit: 2 }, { fresh: true })
    const tile = nodes(view.root).find(node => node.tag === 'section' && node.props.class === 'media-item')
    expect(tile).toBeDefined()
    click(tile!)
    await vi.waitFor(() => expect(router.currentRoute.value.query.preview).toBe(movie.split('.')[2]))
    await vi.waitFor(() => expect(fixture.store.lightbox.visible).toBe(true))
    await vi.waitFor(() => expect(fixture.playableVideoUrl).toHaveBeenCalledWith('/fs?id=' + movie + '&action=PREVIEW', undefined))
    await flush()
    const video = nodes(view.portal).find(node => node.tag === 'video')
    if (video) Object.assign(video, { removeAttribute: vi.fn(), load: vi.fn() })
    expect(video?.props.src).toBe('/fixture/movie-stream')
    expect(query).toHaveBeenCalledOnce()
    reply({ data: { mediaPlayHistory: [{ mediaId: 'second', positionMs: 2100 }, { mediaId: 'movie', positionMs: 900 }] } })
    await flush()
    expect(fixture.store.lightbox.sources.map((source: ISource) => source.data.positionMs)).toEqual([900, 2100])
    const button = (label: string) => nodes(view.portal).find(node => node.props['aria-label'] === label)!
    click(button('mini_player'))
    await flush()
    await router.push('/files')
    await flush()
    expect(nodes(view.portal).some(node => node.props.class === 'mini-player')).toBe(true)
    expect(nodes(view.portal).find(node => node.tag === 'video')).toBe(video)
    click(button('return_to_preview'))
    await flush()
    expect(nodes(view.portal).find(node => node.tag === 'video')).toBe(video)
    click(nodes(view.portal).find(node => String(node.props.class).includes('close-btn'))!)
    await flush()
    expect(router.currentRoute.value.fullPath).toBe('/files')
    expect(nodes(view.portal).find(node => node.tag === 'video')).toBeUndefined()
  } finally {
    view.unmount()
  }
})

it.each([true, false])('pans pinch-zoomed photos and only navigates at fit (phone=%s)', async phone => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('Image', class { removeAttribute() {} })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { callback(); return 1 })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const view = mountLightbox(phone, true)
  fixture.main.lightboxInfoVisible = false
  fixture.main.imageViewQuality = 'original'
  const sources = ['first.jpg', 'second.jpg'].map(name => ({
    name, path: '/' + name, src: '/' + name, size: 1, durationMs: 0,
  }))
  const find = (css: string) => nodes(view.portal).find(node => String(node.props.class ?? '').split(' ').includes(css))
  const image = () => reactive(nodes(view.portal).find(node => node.tag === 'img')!)
  const point = (clientX: number, clientY = 100) => ({ clientX, clientY })
  const gesture = async (x: number, y: number, end = 'onTouchend') => {
    const stage = find('content')!
    const target = image()
    fire(stage, 'onTouchstart', { touches: [point(170)], target, stopPropagation() {} })
    fire(stage, 'onTouchmove', { touches: [point(x, y)], target })
    fire(stage, end, { touches: [], changedTouches: [point(x, y)], target })
    await flush()
  }
  try {
    useOpenMedia().open(0, sources)
    await flush()
    if (phone) {
      expect(find('btn-prev')).toBeUndefined()
      expect(find('btn-next')).toBeUndefined()
    }
    await gesture(35, 105)
    expect(image().props.src).toBe('/second.jpg')
    await gesture(300, 100)
    expect(image().props.src).toBe('/first.jpg')
    await gesture(120, 155)
    await gesture(140, 100)
    await gesture(50, 100, 'onTouchcancel')
    expect(image().props.src).toBe('/first.jpg')
    const target = Object.assign(image(), { width: 300, height: 200, naturalWidth: 1200, naturalHeight: 800 })
    fire(target, 'onLoad', {})
    const stage = find('content')!
    const start = (touches: ReturnType<typeof point>[]) => fire(stage, 'onTouchstart', { touches, target, stopPropagation() {} })
    start([point(170)])
    start([point(170), point(200)])
    fire(stage, 'onTouchmove', { touches: [point(35), point(250)], target, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 200 }) } })
    fire(stage, 'onTouchend', { touches: [point(35)], changedTouches: [point(250)], target })
    fire(stage, 'onTouchend', { touches: [], changedTouches: [point(35)], target })
    await flush()
    expect(image().props.src).toBe('/first.jpg')
    expect(find('v-img-wrapper')?.props.style.transform).not.toContain('scale(1)')
    const before = find('v-img-wrapper')!.props.style.left
    await gesture(40, 100)
    expect(image().props.src).toBe('/first.jpg')
    expect(find('v-img-wrapper')?.props.style.left).not.toBe(before)
  } finally {
    view.unmount()
  }
})

it('uses the encrypted current video path only for Web playback and keeps the media link', async () => {
  const view = mountLightbox(false, false)
  const src = '/fs?id=' + movie + '&action=PREVIEW'
  const path = '/Movies/a #1.mp4'
  const data = { id: 'movie', path, updatedAt: '2026-01-01T00:00:00Z' }
  const streamPath = (url: string) => filePathFromResourceId(key, new URLSearchParams(url.split('?')[1]).get('id')!)
  fixture.store.urlTokenKey = key
  fixture.store.app.access = ['FILES', 'VIDEOS']
  fixture.playableVideoUrl.mockResolvedValueOnce({ url: src, transcoded: false })
  const query = vi.mocked(gqlFetch).mockClear()
  try {
    useOpenMedia().open(0, [{ name: 'a #1.mp4', path, src, fileId: movie, type: DataType.VIDEO, data, size: 1, durationMs: 1000 }])
    await flush()
    const video = nodes(view.portal).find(node => node.tag === 'video')!
    Object.assign(video, { removeAttribute: vi.fn(), load: vi.fn() })
    expect(streamPath(video.props.src)).toBe(path)
    expect(fixture.store.lightbox.sources[0]).toMatchObject({ src, fileId: movie })
    emitter.emit('file_renamed', { oldPath: path, newPath: '/Movies/b.mp4', item: { path: '/Movies/b.mp4' } as any })
    await flush()
    expect(streamPath(video.props.src)).toBe('/Movies/b.mp4')
    const renamed = video.props.src
    fixture.store.lightbox.sources[0].data.updatedAt = '2026-01-02T00:00:00Z'
    await flush()
    expect(video.props.src).not.toBe(renamed)
    expect(streamPath(video.props.src)).toBe('/Movies/b.mp4')
    fixture.store.app.access = ['VIDEOS']
    await flush()
    expect(video.props.src).toBe(src)
    expect(query).not.toHaveBeenCalled()
  } finally {
    view.unmount()
  }
})

it('uses a path for both image qualities without changing the media resource', async () => {
  vi.stubGlobal('Image', class { removeAttribute() {} })
  const view = mountLightbox(false, false)
  const path = '/Pictures/hello #1.jpg'
  const fileId = resourceId(key, { mode: 'c', id: 'fixture' }, { type: 'MEDIA', id: 'photo' })
  const src = '/fs?id=' + fileId + '&action=PREVIEW'
  fixture.store.urlTokenKey = key
  fixture.store.app.access = ['FILES', 'IMAGES']
  const image = () => new URLSearchParams(nodes(view.portal).find(node => node.tag === 'img')!.props.src.split('?')[1])
  try {
    useOpenMedia().open(0, [{ name: 'hello #1.jpg', path, src, fileId, type: DataType.IMAGE, size: 1, durationMs: 0 }])
    await flush()
    expect(filePathFromResourceId(key, image().get('id')!)).toBe(path)
    expect(image().get('size')).toBe('LG')
    fixture.main.imageViewQuality = 'original'
    await flush()
    expect(filePathFromResourceId(key, image().get('id')!)).toBe(path)
    expect(image().has('size')).toBe(false)
    expect(fixture.store.lightbox.sources[0]).toMatchObject({ src, fileId })
  } finally {
    view.unmount()
  }
})
