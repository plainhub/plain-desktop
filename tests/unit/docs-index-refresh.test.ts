import { expect, it, vi } from 'vitest'
import { createSSRApp, h, onServerPrefetch, reactive, ref, toRefs } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { compileStyle, parse } from 'vue/compiler-sfc'
import docListItemSource from '@/views/docs/DocListItem.vue?raw'

const state = vi.hoisted(() => ({
  fetch: vi.fn(), page: undefined as any, handle: undefined as any, list: undefined as any,
  store: undefined as any, beforeRender: undefined as any, loading: false,
}))
vi.mock('pinia', () => ({ storeToRefs: (store: any) => toRefs(store) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => state.store }))
vi.mock('@/lib/api/query', () => ({ docsGQL: 'docs', initLazyQuery: ({ handle }: any) => {
  state.handle = handle
  return { loading: ref(state.loading), fetch: state.fetch }
} }))
vi.mock('@/lib/api/mutation', () => ({ deleteMediaItemsGQL: 'delete', initMutation: () => ({ onDone: vi.fn() }) }))
vi.mock('@/lib/file', () => ({ getSortItems: () => [], isDoc: () => true }))
vi.mock('@/lib/feature', () => ({ hasMediaMove: () => false }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/hooks/media', () => ({ useBuckets: () => ({}), useDeleteMediaItem: () => vi.fn() }))
vi.mock('@/views/docs/hooks/useDocsActions', () => ({ useDocsActions: () => ({}) }))
vi.mock('@/hooks/media-selection', () => ({ useMediaSelectionActions: () => ({}) }))
vi.mock('@/hooks/media-download', () => ({ useMediaDownload: () => ({}) }))
vi.mock('@/hooks/media-page-upload', () => ({ useMediaPageUpload: () => ({}) }))
vi.mock('@/hooks/media-facets', () => ({ useMediaFacets: () => {
  const facets = { tags: ref([]), buckets: ref([]) }
  return { images: facets, videos: facets, audios: facets, docs: facets }
} }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => reactive({
  counter: { docs: 4 }, app: { access: [] }, urlTokenKey: null, audioPlaying: false,
}) }))
vi.mock('@/hooks/media-route', () => ({ useMediaRoute: (dataType: string) => ({
  dataType, page: state.page, limit: ref(2), q: ref(''), filter: reactive({}), onQueryChange: vi.fn(),
}) }))
vi.mock('@/hooks/media-updates', () => ({ useMediaUpdates: (_route: unknown, list: any) => {
  state.list = list
  onServerPrefetch(() => state.beforeRender?.())
} }))
vi.mock('@/components/media/MediaToolbar.vue', () => ({ default: { render: () => h('header') } }))
vi.mock('@/components/media/MediaPageActions.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: { props: ['placeholderKey'], setup: (props: any) => () => h('span', props.placeholderKey) } }))
vi.mock('@/views/docs/DocListItem.vue', () => ({ default: { props: { item: { type: Object, required: true } }, setup: (props: { item: { path: string; title: string } }) =>
  () => h('div', { class: 'doc-row', 'data-path': props.item.path }, props.item.title),
} }))

import DocsView from '@/views/docs/DocsView.vue'

it('applies the document row grid to the loading skeletons in Docs', async () => {
  state.store = reactive({ docSortBy: 'NAME_ASC', docsScrollPaging: false })
  state.page = ref(1)
  state.beforeRender = () => {}
  state.loading = true
  const app = createSSRApp(DocsView)
  app.config.globalProperties.$t = (key: string) => key
  for (const name of ['v-icon-button', 'v-pagination', 'BulkTagDropdown']) app.component(name, () => null)
  app.directive('tooltip', {})
  try {
    const html = await renderToString(app)
    expect(html.match(/class="doc-item selectable-card-skeleton"/g)).toHaveLength(20)
    const { descriptor } = parse(docListItemSource)
    const { content, scoped } = descriptor.styles[0]!
    const { code, errors } = compileStyle({ filename: 'DocListItem.vue', source: content, id: 'data-v-doc-list-item', preprocessLang: 'scss', scoped })
    expect(errors).toEqual([])
    expect(code).toMatch(/\.doc-item\s*\{\s*grid-template-areas:/)
    expect(code).toMatch(/\.doc-item \.doc-icon\s*\{\s*grid-area: icon/)
    expect(code).toMatch(/\.doc-item \.subtitle\s*\{\s*grid-area: subtitle/)
  } finally {
    state.loading = false
  }
})

it('replaces all loaded rows after a successful rename, without losing the current scroll window', async () => {
  state.store = reactive({ docSortBy: 'NAME_ASC', docsScrollPaging: true })
  state.page = ref(1)
  const doc = (id: string, title: string) => ({ id, title, path: '/docs/' + title })
  const second = doc('2', 'Manual.md')
  const third = doc('3', 'Notes.md')
  const fourth = doc('4', 'Readme.md')
  state.beforeRender = () => {
    state.handle({ items: [doc('1', 'Agenda.md'), second], total: 4 }, '', { variables: { offset: 0, limit: 2 } })
    state.page.value = 2
    state.handle({ items: [third, fourth], total: 4 }, '', { variables: { offset: 2, limit: 2 } })
    state.list.refresh()
    state.handle({ items: [second, third, fourth, doc('1', 'Schedule.md')], total: 4 }, '', { variables: { offset: 0, limit: 4 } })
  }
  const app = createSSRApp(DocsView)
  app.config.globalProperties.$t = (key: string) => key
  for (const name of ['v-icon-button', 'v-pagination', 'BulkTagDropdown']) app.component(name, { render: () => null })
  app.directive('tooltip', {})
  const html = await renderToString(app)
  expect(state.fetch).toHaveBeenLastCalledWith(
    { offset: 0, limit: 4, query: '', sortBy: 'NAME_ASC', skipCount: true }, { force: true, latest: true },
  )
  expect(html.match(/class="doc-row"/g)).toHaveLength(4)
  expect(html).not.toContain('Agenda.md')
  expect(html).toMatch(/data-path="\/docs\/Schedule\.md"[^>]*>Schedule\.md/)
})

it('replaces revoked content with the permission placeholder without a toast', async () => {
  state.store = reactive({ docSortBy: 'NAME_ASC', docsScrollPaging: true })
  state.page = ref(1)
  state.beforeRender = () => {
    state.handle({ items: [{ id: '1', title: 'Fixture', path: '/docs/fixture' }], total: 1 }, '')
    state.handle(null, 'NETWORK_ERROR')
    expect(state.list.items.value).toHaveLength(1)
    state.handle(null, 'NO_PERMISSION')
    expect(state.list.items.value).toHaveLength(0)
  }
  const app = createSSRApp(DocsView)
  app.config.globalProperties.$t = (key: string) => key
  app.directive('tooltip', {})
  const html = await renderToString(app)
  expect(html).toContain('NO_PERMISSION')
  expect(html).not.toContain('class="doc-row"')
  expect((await import('@/components/toaster')).default).not.toHaveBeenCalled()
})
