import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { createSSRApp, defineComponent, h, KeepAlive, nextTick, ref, type Ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import FeedsSidebar2 from '@/views/feeds/FeedsSidebar2.vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'
import Sidebar2ItemSkeleton from '@/components/Sidebar2ItemSkeleton.vue'

const fixture = vi.hoisted(() => {
  const viewport = Object.assign(new EventTarget(), { innerWidth: 1200, innerHeight: 800 })
  vi.stubGlobal('window', viewport)
  return { items: [] as { id: string; image: string }[], listLoading: true, viewport, itemsRef: undefined as unknown as Ref<{ id: string; image: string }[]>, loadingRef: undefined as unknown as Ref<boolean>, errorRef: undefined as unknown as Ref<string>, switchingRef: undefined as unknown as Ref<boolean>, displayedQueryRef: undefined as unknown as Ref<string> }
})

vi.mock('@/stores/temp', () => ({ useTempStore: () => ({}) }))
vi.mock('@/hooks/native-resource-url', () => ({}))
vi.mock('@/lib/api/file', () => ({}))
vi.mock('@/views/feeds/hooks/useFeedEntriesData', async () => {
  const { onActivated, onDeactivated, ref } = await import('vue')
  return { useFeedEntriesData: () => {
    const items = fixture.itemsRef = ref(fixture.items)
    const listLoading = fixture.loadingRef = ref(fixture.listLoading)
    const listError = fixture.errorRef = ref('')
    const switching = fixture.switchingRef = ref(false)
    const displayedQuery = fixture.displayedQueryRef = ref('')
    onActivated(() => { listLoading.value = fixture.listLoading })
    onDeactivated(() => { listLoading.value = false })
    return { items, listLoading, listError, switching, displayedQuery, route: { params: { id: 'entry' } } }
  } }
})
vi.mock('@/components/virtualscroll', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({
    props: { keeps: { type: Number, default: 100 }, dataSources: Array },
    setup(props) { return () => h('div', { 'data-keeps': props.keeps, 'data-items': props.dataSources?.length }) },
  }) }
})
vi.mock('@/views/feeds/hooks/useFeedEntriesActions', () => ({ useFeedEntriesActions: () => ({}) }))

function renderFeedSidebar() {
  const app = createSSRApp(FeedsSidebar2)
  app.config.globalProperties.$t = (key: string) => key
  app.component('Sidebar2', (_, { slots }) => slots.default!({ compact: true }))
  app.directive('tooltip', {})
  for (const name of ['ListTopBar', 'BulkDeleteButton', 'BulkTagDropdown', 'VIconButton', 'Sidebar2ListItem', 'ItemTags', 'VCircularProgress', 'NoDataPlaceholder']) {
    app.component(name, () => null)
  }
  app.component('Sidebar2ItemSkeleton', Sidebar2ItemSkeleton)
  return renderToString(app)
}

afterAll(() => vi.unstubAllGlobals())

afterEach(() => {
  fixture.items = []
  fixture.listLoading = true
})

function mountFeedSidebar(visible = ref(true)) {
  const sidebar = clientTemplate(FeedsSidebar2, 'src/views/feeds/FeedsSidebar2.vue')
  clientTemplate(Sidebar2ItemSkeleton, 'src/components/Sidebar2ItemSkeleton.vue')
  const components = Object.fromEntries(['ListTopBar', 'BulkDeleteButton', 'BulkTagDropdown', 'FeedSaveToNotesButton', 'VIconButton', 'Sidebar2ListItem', 'ItemTags', 'VCircularProgress'].map(name => [name, { render: () => null }]))
  const view = renderView(defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => visible.value ? h(sidebar) : h('aside') }) }), {}, {
    ...components,
    Sidebar2: (_, { attrs, slots }) => h('aside', attrs, slots.default!()),
    Sidebar2ItemSkeleton,
    NoDataPlaceholder: { props: ['placeholderKey'], render() { return h('div', { 'data-empty': this.placeholderKey || 'empty' }) } },
  })
  const classes = (name: string) => nodes(view.root).filter(node => String(node.props.class ?? '').split(' ').includes(name))
  const empty = () => nodes(view.root).find(node => node.props['data-empty'])
  const rows = () => nodes(view.root).find(node => node.props['data-items'])
  return { ...view, classes, empty, rows }
}

it('never flashes the feed skeleton or empty state on a fast first load', async () => {
  vi.useFakeTimers()
  const view = mountFeedSidebar()
  try {
    expect(view.classes('selectable-card-skeleton')).toHaveLength(0)
    expect(view.empty()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(60)
    fixture.itemsRef.value = [{ id: 'entry', image: '' }]
    fixture.loadingRef.value = false
    await nextTick()
    expect(view.rows()?.props['data-items']).toBe(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(view.classes('selectable-card-skeleton')).toHaveLength(0)
    expect(view.empty()).toBeUndefined()
  } finally { view.unmount(); vi.useRealTimers() }
})

it('renders the existing two-line skeleton only for a slow feed load, then shows the actual empty or error result', async () => {
  vi.useFakeTimers()
  const view = mountFeedSidebar()
  try {
    await vi.advanceTimersByTimeAsync(99)
    expect(view.classes('selectable-card-skeleton')).toHaveLength(0)
    expect(view.empty()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(view.classes('selectable-card-skeleton')).toHaveLength(20)
    expect(view.classes('subtitle')).toHaveLength(20)
    expect(view.classes('skeleton-image')).toHaveLength(20)
    fixture.loadingRef.value = false
    await nextTick()
    expect(view.classes('selectable-card-skeleton')).toHaveLength(0)
    expect(view.empty()?.props['data-empty']).toBe('empty')
    fixture.loadingRef.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(40)
    fixture.errorRef.value = 'NO_PERMISSION'
    fixture.loadingRef.value = false
    await nextTick()
    expect(view.empty()?.props['data-empty']).toBe('NO_PERMISSION')
    await vi.advanceTimersByTimeAsync(100)
    expect(view.classes('selectable-card-skeleton')).toHaveLength(0)
  } finally { view.unmount(); vi.useRealTimers() }
})

it('cancels the delayed skeleton when leaving or unmounting a loading feed sidebar', async () => {
  vi.useFakeTimers()
  const visible = ref(true)
  const view = mountFeedSidebar(visible)
  try {
    await vi.advanceTimersByTimeAsync(40)
    visible.value = false
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(100)
    visible.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(99)
    expect(view.classes('selectable-card-skeleton')).toHaveLength(0)
    expect(view.empty()).toBeUndefined()
    expect(vi.getTimerCount()).toBe(1)
  } finally {
    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
  }
})

it('keeps the sidebar and old rows inert until a new filter result replaces the virtual list in one render', async () => {
  fixture.items = [{ id: 'all', image: '' }]
  fixture.listLoading = false
  const view = mountFeedSidebar()
  try {
    const sidebar = nodes(view.root).find(node => node.tag === 'aside')!
    const oldRows = view.rows()
    expect(oldRows?.props['data-items']).toBe(1)
    fixture.switchingRef.value = true
    fixture.loadingRef.value = true
    await nextTick()
    expect(sidebar.props.inert).toBe(true)
    expect(view.rows()).toBe(oldRows)
    expect(view.empty()).toBeUndefined()
    fixture.itemsRef.value = [{ id: 'bbc', image: '' }]
    fixture.displayedQueryRef.value = 'feed_id:bbc'
    fixture.switchingRef.value = false
    fixture.loadingRef.value = false
    await nextTick()
    expect(nodes(view.root).find(node => node.tag === 'aside')).toBe(sidebar)
    expect(sidebar.props.inert).toBe(false)
    expect(view.rows()).not.toBe(oldRows)
    expect(view.rows()?.props['data-items']).toBe(1)
  } finally { view.unmount() }
})

it('bounds the rendered feed rows by viewport height without dropping data', async () => {
  fixture.items = Array.from({ length: 100 }, (_, index) => ({ id: String(index), image: '' }))
  fixture.listLoading = false
  const original = fixture.viewport.innerHeight
  try {
    for (const [height, keeps] of [[0, 3], [480, 15], [960, 30], [2400, 72]]) {
      fixture.viewport.innerHeight = height
      fixture.viewport.dispatchEvent(new Event('resize'))
      const html = await renderFeedSidebar()
      expect(html).toContain(`data-keeps="${keeps}" data-items="100"`)
    }
  } finally {
    fixture.viewport.innerHeight = original
    fixture.viewport.dispatchEvent(new Event('resize'))
  }
})

it('removes the shared Markdown inset for both loading and loaded feed articles', () => {
  const filename = 'src/views/feeds/FeedEntryView.vue'
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const style = descriptor.styles.find(style => !style.scoped)!
  const { code, errors } = compileStyle({ filename, id: 'feed', source: style.content, preprocessLang: 'scss' })
  expect(errors).toEqual([])
  expect(code).toMatch(/\.main-feed-entry \.content \.md-container\s*\{\s*padding-inline: 0;/)
})

it('allows the feed title column to shrink and truncates long source links', () => {
  const filename = 'src/styles/_list.scss'
  const { code, errors } = compileStyle({ filename, id: 'list', source: readFileSync(filename, 'utf8'), preprocessLang: 'scss' })
  expect(errors).toEqual([])
  expect(code).toMatch(/\.sidebar2-item \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto;/)
  expect(code).toMatch(/\.sidebar2-item > \.subtitle > \.info > a \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/)
})
