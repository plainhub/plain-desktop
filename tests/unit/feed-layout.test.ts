import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it, vi } from 'vitest'
import FeedsSidebar2 from '@/views/feeds/FeedsSidebar2.vue'
import Sidebar2ItemSkeleton from '@/components/Sidebar2ItemSkeleton.vue'

vi.mock('@/stores/temp', () => ({ useTempStore: () => ({}) }))
vi.mock('@/hooks/native-resource-url', () => ({}))
vi.mock('@/lib/api/file', () => ({}))
vi.mock('@/views/feeds/hooks/useFeedEntriesData', () => ({
  useFeedEntriesData: () => ({ items: [], listLoading: true, route: { params: { id: 'entry' } } }),
}))
vi.mock('@/views/feeds/hooks/useFeedEntriesActions', () => ({ useFeedEntriesActions: () => ({}) }))

it('renders two-line rows with thumbnails in the compact feed sidebar', async () => {
  const app = createSSRApp(FeedsSidebar2)
  app.config.globalProperties.$t = (key: string) => key
  app.component('Sidebar2', (_, { slots }) => slots.default!({ compact: true }))
  app.directive('tooltip', {})
  for (const name of ['ListTopBar', 'BulkDeleteButton', 'BulkTagDropdown', 'VIconButton', 'Sidebar2ListItem', 'ItemTags', 'VCircularProgress', 'NoDataPlaceholder']) {
    app.component(name, () => null)
  }
  app.component('Sidebar2ItemSkeleton', Sidebar2ItemSkeleton)
  const html = await renderToString(app)
  expect(html.match(/class="sidebar2-item selectable-card-skeleton"/g) ?? []).toHaveLength(20)
  expect(html.match(/class="subtitle"/g) ?? []).toHaveLength(20)
  expect(html.match(/class="skeleton-image lg"/g) ?? []).toHaveLength(20)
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
