import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useMediaDownload } from '@/hooks/media-download'
import { useSelectable } from '@/hooks/list'
import { DataType } from '@/lib/data'

const downloads = vi.hoisted(() => ({ file: vi.fn(), zip: vi.fn() }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null) }) }))
vi.mock('@/hooks/files', () => ({
  useDownload: () => ({ downloadEach: downloads.file }),
  useDownloadItems: () => ({ downloadItems: downloads.zip }),
}))
vi.mock('@/lib/api/mutation', () => ({ initMutation: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))

it('downloads the current selection and keeps system photo names and query-wide targets', async () => {
  const items = ref([
    { id: 'a', title: 'A.jpg', path: 'ph://photo', size: 42 },
    { id: 'b', title: 'B.png', path: '/images/B.png', size: 99 },
  ])
  const q = ref('')
  const selection = useSelectable(items)
  const download = useMediaDownload({ dataType: DataType.IMAGE, q }, items, selection)
  selection.selectedIds.value = ['a']
  download.selected()
  expect(downloads.file).toHaveBeenCalledWith([{ path: 'ph://photo', size: 42, fileName: 'A.jpg', mediaId: 'a' }], 'images')
  expect(selection.checked.value).toBe(false)

  selection.selectAll()
  download.selected()
  expect(downloads.zip).toHaveBeenCalledWith(false, ['a', 'b'], '')
  q.value = 'trash:true'
  selection.selectRealAll()
  download.selected()
  expect(downloads.zip).toHaveBeenLastCalledWith(true, ['a', 'b'], 'trash:true')

  selection.clearSelection()
  selection.selectAll()
  downloads.file.mockClear()
  await download.each()
  expect(downloads.file).toHaveBeenCalledExactlyOnceWith([
    { path: 'ph://photo', size: 42, fileName: 'A.jpg', mediaId: 'a' }, { path: '/images/B.png', size: 99 },
  ], 'images')
  expect(selection.checked.value).toBe(false)
})
