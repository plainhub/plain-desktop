import PageUploads from '@/components/PageUploads.vue'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({
  store: undefined as any,
  gqlFetch: vi.fn(),
  sort: undefined as any,
}))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal<typeof import('vue-router')>(),
  useRoute: () => reactive({ path: '/audios', fullPath: '/audios', query: {} }),
}))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => state.store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({
  counter: { audios: 2 }, app: { access: [] }, urlTokenKey: ref(null), audioPlaying: false,
}) }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: state.gqlFetch }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: () => vi.fn(), onAttached: () => vi.fn() } }))
vi.mock('@/lib/api/file', () => ({ getFileId: (_: unknown, path: string) => path }))
vi.mock('@/lib/feature', () => ({ hasMediaMove: () => false }))
vi.mock('@/lib/file', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/file')>(), getSortItems: () => [] }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/hooks/audio-playlist-store', () => ({ audioPlayback: ref({}) }))
vi.mock('@/hooks/media', () => ({
  useBuckets: () => ({ view: vi.fn() }), useDeleteMediaItem: () => vi.fn(),
  useBucketsTags: () => ({ tags: ref([]), buckets: ref([]), fetch: vi.fn() }),
}))
vi.mock('@/hooks/media-facets', () => ({ useMediaFacets: () => undefined }))
vi.mock('@/views/audios/hooks/useAudiosHooks', () => ({
  useAudioPlayer: () => ({ play: vi.fn(), playPath: ref(''), loading: ref(false), pause: vi.fn() }),
  useAddToPlaylist: () => ({ addItemsToPlaylist: vi.fn(), addToPlaylist: vi.fn(), removeFromPlaylist: vi.fn(), isInPlaylist: () => false }),
}))
vi.mock('@/hooks/media-selection', () => ({ useMediaSelectionActions: () => ({}) }))
vi.mock('@/hooks/media-download', () => ({ useMediaDownload: () => ({ downloadFile: vi.fn() }) }))
vi.mock('@/hooks/media-page-upload', () => ({ useMediaPageUpload: () => ({ uploadMenu: ref({}) }) }))
vi.mock('@/components/media/MediaToolbar.vue', () => ({ default: defineComponent({ render() { return h('header', this.$slots.actions?.()) } }) }))
vi.mock('@/components/media/MediaPageActions.vue', () => ({ default: defineComponent({ emits: ['sort'], setup: (_, { emit }) => { state.sort = (value: string) => emit('sort', value); return () => h('div', { class: 'page-actions' }) } }) }))
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: defineComponent({ render: () => h('div', { class: 'empty' }) }) }))
vi.mock('@/components/LayoutPanel.vue', () => ({ default: defineComponent({ setup: (_, { slots }) => () => h('div', { class: 'main-list' }, slots.default?.({ compact: false })) }) }))
vi.mock('@/views/audios/AudioActionButtons.vue', () => ({ default: defineComponent({ render: () => null }) }))
vi.mock('@/views/audios/AudioPlaylistRemoveButton.vue', () => ({ default: defineComponent({ render: () => null }) }))
vi.mock('@/views/audios/AudioListItem.vue', () => ({ default: defineComponent({ props: ['item'], setup: props => () => h('div', { class: 'audio', 'data-id': props.item.id }) }) }))
vi.mock('@/views/audios/AudioSkeletonItem.vue', () => ({ default: defineComponent({ render: () => h('div', { class: 'skeleton' }) }) }))

import AudiosView from '@/views/audios/AudiosView.vue'
clientTemplate(PageUploads, 'src/components/PageUploads.vue')
clientTemplate(AudiosView, 'src/views/audios/AudiosView.vue')

afterEach(() => { vi.unstubAllGlobals() })

const audio = (id: string) => ({ id, path: `/${id}.mp3`, title: id })

const flush = async () => { for (let i = 0; i < 4; i++) { await nextTick(); await Promise.resolve() } }

it.each([false, true])('keeps loaded audios visible while re-sorting (scroll paging: %s)', async (scrollPaging) => {
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  state.store = { pageSize: 50, audioSortBy: ref('TITLE_ASC'), audiosScrollPaging: ref(scrollPaging) }
  const pending: { variables: any; resolve: (value: unknown) => void }[] = []
  state.gqlFetch.mockReset()
  state.gqlFetch.mockImplementation((_: unknown, variables: unknown) => new Promise(resolve => pending.push({ variables, resolve })))
  const view = renderView(AudiosView, {}, {
    'v-icon-button': { render: () => null }, 'v-pagination': { render: () => null }, BulkTagDropdown: { render: () => null },
  })
  const rendered = (cls: string) => nodes(view.root).filter(n => n.props.class === cls)
  const ids = () => rendered('audio').map(n => n.props['data-id'])
  try {
    expect(pending).toHaveLength(1)
    pending[0].resolve({ data: { items: [audio('a'), audio('b')], total: 2 } })
    await flush()
    await flush()
    expect(ids()).toEqual(['a', 'b'])

    state.sort('TITLE_DESC')
    await flush()
    expect(pending).toHaveLength(2)
    expect(pending[1].variables).toMatchObject({ offset: 0, sortBy: 'TITLE_DESC' })
    expect(ids()).toEqual(['a', 'b'])
    expect(rendered('skeleton')).toHaveLength(0)
    expect(rendered('empty')).toHaveLength(0)

    pending[1].resolve({ data: { items: [audio('b'), audio('a')], total: 2 } })
    await flush()
    expect(ids()).toEqual(['b', 'a'])
  } finally { view.unmount() }
})
