import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h, inject, onServerPrefetch, reactive, ref, toRefs } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { mediaActionsKey } from '@/hooks/media-item'
const downloadFile = vi.fn()
let downloadTrack: () => void
const state = vi.hoisted(() => ({ handle: undefined as any, list: undefined as any, fetch: vi.fn(), loading: undefined as any, store: undefined as any, page: undefined as any, beforeRender: undefined as any }))
vi.mock('@/stores/main', () => ({ useMainStore: () => state.store }))
vi.mock('pinia', () => ({ storeToRefs: (store: any) => toRefs(reactive(store)) }))
vi.mock('@/lib/api/query', () => ({ audiosGQL: 'audios', initLazyQuery: ({ handle }: any) => { state.handle = handle; return { loading: state.loading, fetch: state.fetch } } }))
vi.mock('@/lib/api/file', () => ({ getFileId: (_: unknown, path: string) => path }))
vi.mock('@/lib/feature', () => ({ hasMediaMove: () => false }))
vi.mock('@/lib/file', () => ({ getSortItems: () => [], isAudio: () => true }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/hooks/audio-playlist-store', () => ({ audioPlayback: ref({}) }))
vi.mock('@/hooks/media', () => ({ useBuckets: () => ({}), useDeleteMediaItem: () => vi.fn() }))
vi.mock('@/views/audios/hooks/useAudiosHooks', () => ({ useAudioPlayer: () => ({}), useAddToPlaylist: () => ({}) }))
vi.mock('@/hooks/media-selection', () => ({ useMediaSelectionActions: () => ({}) }))
vi.mock('@/hooks/media-download', () => ({ useMediaDownload: () => ({ downloadFile }) }))
vi.mock('@/hooks/media-page-upload', () => ({ useMediaPageUpload: () => ({ uploadMenu: ref({}) }) }))
vi.mock('@/hooks/media-facets', () => ({ useMediaFacets: () => {
  const facets = { tags: ref([]), buckets: ref([]) }
  return { images: facets, videos: facets, audios: facets, docs: facets }
} }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => reactive({
  counter: { audios: 4 }, app: { access: [] }, urlTokenKey: null, audioPlaying: false,
}) }))
vi.mock('@/hooks/media-route', () => ({ useMediaRoute: (dataType: string) => ({
  dataType, page: state.page, limit: ref(50), q: ref(''), filter: reactive({}), onQueryChange: vi.fn(),
}) }))
vi.mock('@/hooks/media-updates', () => ({ useMediaUpdates: (_route: unknown, list: any) => {
  state.list = list
  onServerPrefetch(() => state.beforeRender?.())
} }))
vi.mock('@/components/media/MediaToolbar.vue', () => ({ default: defineComponent({ render() { return h('header', this.$slots.actions?.()) } }) }))
vi.mock('@/components/media/MediaPageActions.vue', () => ({ default: defineComponent({ props: ['upload'], render() { return this.upload ? h('button', 'Upload') : null } }) }))
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: defineComponent({ props: ['loading'], setup: (props) => () => h('div', { class: 'empty', 'data-loading': String(props.loading) }) }) }))
vi.mock('@/views/audios/AudioListItem.vue', () => ({ default: defineComponent({ props: ['item', 'showUpdatedAt'], setup(props) {
  const { downloadMediaFile } = inject(mediaActionsKey)!
  downloadTrack = () => downloadMediaFile(props.item)
  return () => h('div', { class: 'audio', 'data-id': props.item.id, 'data-updated-at': String(props.showUpdatedAt) })
} }) }))
vi.mock('@/views/audios/AudioSkeletonItem.vue', () => ({ default: defineComponent({ render: () => h('div', { class: 'skeleton' }) }) }))
import AudiosView from '@/views/audios/AudiosView.vue'
async function render(beforeRender?: () => void, collectionQuery?: string) {
  state.store = reactive({ audioSortBy: 'UPDATED_AT_DESC', audiosScrollPaging: true })
  state.page = ref(1)
  state.loading = ref(true)
  state.fetch.mockReset()
  state.beforeRender = beforeRender
  const app = createSSRApp(AudiosView, { collectionQuery })
  app.config.globalProperties.$t = (key: string) => key
  for (const name of ['v-icon-button', 'v-pagination', 'BulkTagDropdown']) app.component(name, { render: () => null })
  app.directive('tooltip', {})
  return renderToString(app)
}
afterEach(() => vi.unstubAllGlobals())
it('keeps the single track download name when using shared media actions', async () => {
  const path = '/music/Test Song Demo.ogg'
  await render(() => state.handle({ items: [{ id: 'track', path }], total: 1 }, '', { variables: { offset: 0, limit: 50 } }))
  downloadTrack()
  expect(downloadFile).toHaveBeenCalledExactlyOnceWith(path, 'Test-Song Demo.ogg')
})
it('keeps the empty state visible during index refresh instead of flashing skeletons', async () => {
  expect((await render()).match(/class="skeleton"/g)).toHaveLength(20)
  const html = await render(() => {
    state.handle({ items: [], total: 0 }, '', { variables: { offset: 0, limit: 50 } })
    state.loading.value = true
    state.list.refresh()
  })
  expect(html).not.toContain('class="skeleton"')
  expect(html).toContain('class="empty" data-loading="false"')
})
it('replaces the loaded audio window on index refresh and appends only actual next pages', async () => {
  const audio = (id: string) => ({ id, path: `/${id}.ogg` })
  const html = await render(() => {
    state.handle({ items: [audio('first')], total: 100 }, '', { variables: { offset: 0, limit: 50 } })
    state.page.value = 2
    state.handle({ items: [audio('second')], total: 100 }, '', { variables: { offset: 50, limit: 50 } })
    expect(state.list.items.value.map((item: any) => item.id)).toEqual(['first', 'second'])
    state.list.refresh()
    expect(state.list.items.value.map((item: any) => item.id)).toEqual(['first', 'second'])
    state.handle({ items: [audio('first'), audio('new')], total: 2 }, '', { variables: { offset: 0, limit: 100 } })
    expect(state.list.items.value.map((item: any) => item.id)).toEqual(['first', 'new'])
  })
  expect(state.fetch).toHaveBeenLastCalledWith({ offset: 0, limit: 100, query: '', sortBy: 'UPDATED_AT_DESC', skipCount: true }, { force: true, latest: true })
  expect(html.match(/class="audio"/g)).toHaveLength(2)
  expect(html).not.toContain('data-id="second"')
  expect(html).not.toContain('class="skeleton"')
})

it.each([
  ['UPDATED_AT_ASC', true], ['UPDATED_AT_DESC', true],
  ['TITLE_ASC', false], ['TITLE_DESC', false], ['SIZE_ASC', false], ['SIZE_DESC', false],
])('shows updated time only for date sorting (%s)', async (sortBy, showUpdatedAt) => {
  const html = await render(() => {
    state.store.audioSortBy = sortBy
    state.handle({ items: [{ id: 'track', path: '/sample.ogg' }], total: 1 }, '', { variables: { offset: 0, limit: 50 } })
  })
  expect(html).toContain(`data-id="track" data-updated-at="${showUpdatedAt}"`)
})

it('offers uploads on the main library but not inside artists or playlists', async () => {
  const library = await render()
  expect(library).toContain('Upload')
  expect(library).toContain('type="file"')
  for (const query of ['artist:=Fixture', 'ids:a,b']) {
    const html = await render(undefined, query)
    expect(html).not.toContain('Upload')
    expect(html).not.toContain('type="file"')
    expect(html).not.toContain('drag-mask')
  }
})
