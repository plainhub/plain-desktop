import { storeToRefs } from 'pinia'
import type { Ref } from 'vue'
import { useDownload, useDownloadItems } from '@/hooks/files'
import type { useSelectable } from '@/hooks/list'
import type { MediaRoute } from '@/hooks/media-route'
import { generateDownloadFileName } from '@/lib/format'
import type { IMedia } from '@/lib/interfaces'
import { mediaFileName } from '@/lib/media/file-name'
import { isSystemPhotoPath } from '@/lib/media/trash-path'
import { mediaGroups } from '@/lib/tag'
import { useTempStore } from '@/stores/temp'

type DownloadItem = Pick<IMedia, 'id' | 'path' | 'title' | 'size'>
type Selection = Pick<ReturnType<typeof useSelectable>, 'clearSelection' | 'realAllChecked' | 'selectedIds' | 'selectedIdSet'>

export function useMediaDownload({ dataType, q }: Pick<MediaRoute, 'dataType' | 'q'>, items: Ref<DownloadItem[]>, selection: Selection) {
  const { urlTokenKey } = storeToRefs(useTempStore())
  const { clearSelection, realAllChecked, selectedIds, selectedIdSet } = selection
  const { downloadItems: downloadItemsZip } = useDownloadItems(
    urlTokenKey,
    dataType,
    clearSelection,
    () => generateDownloadFileName(mediaGroups[dataType])
  )
  const { downloadFile, downloadEach } = useDownload(urlTokenKey)

  function entry(item: DownloadItem) {
    const { path, size } = item
    return isSystemPhotoPath(path) ? { path, size, fileName: mediaFileName(item), mediaId: item.id } : { path, size }
  }

  function downloadMediaFile(item: DownloadItem) {
    return downloadEach([entry(item)], mediaGroups[dataType])
  }

  function selected() {
    const ids = selectedIds.value
    if (!realAllChecked.value && ids.length === 1) {
      const item = items.value.find(it => it.id === ids[0])
      if (item) {
        void downloadMediaFile(item)
        clearSelection()
        return
      }
    }
    void downloadItemsZip(realAllChecked.value, ids, q.value)
  }

  async function each() {
    const rows = items.value.filter(item => selectedIdSet.value.has(item.id))
    await downloadEach(rows.map(entry), mediaGroups[dataType])
    clearSelection()
  }

  return { selected, each, downloadFile, downloadMediaFile }
}
