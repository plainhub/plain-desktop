import { useFileDownloadSelection } from '@/hooks/file-download-selection'
import { useListError } from '@/hooks/list-error'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { onActivated, onDeactivated, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { type IFile, enrichFile } from '@/lib/file'
import { useTempStore, type IUploadItem } from '@/stores/temp'
import { initLazyQuery, recentFilesGQL } from '@/lib/api/query'
import emitter from '@/plugins/eventbus'
import type { IFileDeletedEvent, IFileRenamedEvent } from '@/lib/interfaces'
import { createRefreshScheduler } from '@/lib/refresh-scheduler'
import { useCompactLayout } from '@/hooks/panel-layout'
import { useFilePreviewList } from '@/hooks/file-preview-list'

export function useFilesRecent() {
  const { t } = useI18n()
  const compact = useCompactLayout()
  const { app } = storeToRefs(useTempStore())
  const items = ref<IFile[]>([])
  const list = useFilePreviewList(items)
  const { selectedIds, clearSelection, total } = list.selection
  const { downloadEach, downloadFiles } = list
  const { listError, setListError } = useListError(items, total)

  const downloads = useFileDownloadSelection({ items, selectedIds, clearSelection, downloadEach, downloadFiles, t })

  const { loading, fetch } = initLazyQuery({
    handle: async (data: any, error: string) => {
      setListError(error)
      if (!error) {
        const files = data.recentFiles.map((item: any) => enrichFile(item))
        items.value = files
        total.value = files.length
      }
    },
    document: recentFilesGQL,
  })

  const uploadRefresh = createRefreshScheduler(() => fetch())
  const uploadTaskDoneHandler = (r: IUploadItem) => { if (r.status === 'done') uploadRefresh.schedule() }
  const fileDeletedHandler = (event: IFileDeletedEvent) => {
    const previous = items.value
    const remaining = previous.filter((item) => item.id !== event.item.id)
    if (remaining.length === previous.length) return
    items.value = remaining
    total.value = remaining.length
  }
  const fileRenamedHandler = (_event: IFileRenamedEvent) => fetch()
  const accessUpdatedHandler = () => fetch()
  let stopPermissionsUpdated: (() => void) | undefined

  onActivated(() => {
    fetch()
    emitter.on('upload_task_done', uploadTaskDoneHandler)
    emitter.on('file_deleted', fileDeletedHandler)
    emitter.on('file_renamed', fileRenamedHandler)
    stopPermissionsUpdated = graphqlSubscriptions.subscribe('accessUpdated', accessUpdatedHandler)
  })

  onDeactivated(() => {
    uploadRefresh.dispose()
    emitter.off('upload_task_done', uploadTaskDoneHandler)
    emitter.off('file_deleted', fileDeletedHandler)
    emitter.off('file_renamed', fileRenamedHandler)
    stopPermissionsUpdated?.()
  })

  return { app, items, list, listError, loading, compact, ...downloads }
}
