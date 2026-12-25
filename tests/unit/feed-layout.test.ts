import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import FeedsSidebar2 from '@/views/feeds/FeedsSidebar2.vue'
import Sidebar2ItemSkeleton from '@/components/Sidebar2ItemSkeleton.vue'

const fixture = vi.hoisted(() => {
  const viewport = Object.assign(new EventTarget(), { innerWidth: 1200, innerHeight: 800 })
  vi.stubGlobal('window', viewport)
  return { items: [] as { id: string; image: string }[], listLoading: true, viewport }
})

vi.mock('@/stores/temp', () => ({ useTempStore: () => ({}) }))
vi.mock('@/hooks/native-resource-url', () => ({}))
vi.mock('@/lib/api/file', () => ({}))
vi.mock('@/views/feeds/hooks/useFeedEntriesData', async () => {
  const { ref } = await import('vue')
  return { useFeedEntriesData: () => ({ items: ref(fixture.items), listLoading: fixture.listLoading, route: { params: { id: 'entry' } } }) }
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

it('renders two-line rows with thumbnails in the compact feed sidebar', async () => {
  const html = await renderFeedSidebar()
  expect(html.match(/class="sidebar2-item selectable-card-skeleton"/g) ?? []).toHaveLength(20)
  expect(html.match(/class="subtitle"/g) ?? []).toHaveLength(20)
  expect(html.match(/class="skeleton-image lg"/g) ?? []).toHaveLength(20)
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
