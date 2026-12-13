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

type DownloadItem = Pick<IMedia, 'id' | 'path' | 'title'>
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
  const { downloadFile } = useDownload(urlTokenKey)

  function downloadMediaFile(item: DownloadItem) {
    if (isSystemPhotoPath(item.path)) {
      return downloadFile(item.path, mediaFileName(item), item.id)
    }
    return downloadFile(item.path)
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
    for (const item of rows) {
      void downloadMediaFile(item)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    clearSelection()
  }

  return { selected, each, downloadFile, downloadMediaFile }
}
