import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { expect, it, vi } from 'vitest'
import DocListItem from '@/views/docs/DocListItem.vue'

vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/lib/api/file', () => ({ getFileName: () => 'sample.txt' }))
vi.mock('@/lib/format', () => ({ formatFileSize: String, formatDateTimeFull: String, formatTimeAgo: String }))
vi.mock('@/components/OnlinePreviewIcon.vue', () => ({ default: () => null }))

async function renderRow(trash: boolean, readOnly = false) {
  const app = createSSRApp(DocListItem, {
    item: { id: 'sample', path: '/sample.txt', extension: 'txt', tags: [] },
    index: 0, readOnly, filter: { trash }, trashLoading: () => false, restoreLoading: () => false,
    trash: vi.fn(), restore: vi.fn(), deleteItem: vi.fn(),
  })
  app.config.globalProperties.$t = (key: string) => key
  app.directive('tooltip', { getSSRProps: ({ value }) => ({ title: value }) })
  for (const name of ['VCheckbox', 'FieldId', 'ItemTags', 'VDropdown', 'DeleteConfirmPopup']) {
    app.component(name, () => null)
  }
  app.component('VIconButton', (attrs) => h('button', attrs))
  app.component('DownloadButton', () => h('button', 'download'))
  app.component('TagRelationsDropdown', () => h('button', 'tags'))
  return renderToString(app)
}

it('shows trash, download and tags on a document row', async () => {
  const row = await renderRow(false)
  expect(row).toContain('move_to_trash')
  expect(row).toContain('download')
  expect(row).toContain('tags')
})

it('shows delete, restore and download in Trash without tagging', async () => {
  const row = await renderRow(true)
  expect(row).toContain('delete')
  expect(row).toContain('restore')
  expect(row).toContain('download')
  expect(row).not.toContain('tags')
})

it('keeps search results read-only even when actions are supplied', async () => {
  expect(await renderRow(false, true)).not.toContain('class="actions"')
})
