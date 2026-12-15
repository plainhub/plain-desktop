import type { Ref } from 'vue'
import toast from '@/components/toaster'
import { showActionError } from '@/hooks/show-action-error'
import { initMutation, setTempValueGQL } from '@/lib/api/mutation'
import type { IFile } from '@/lib/file'
import { generateRecordId } from '@/lib/record-id.generated'

export interface FileDownloadSelection {
  items: Ref<IFile[]>
  selectedIds: Ref<string[]>
  clearSelection: () => void
  downloadEach: (items: IFile[]) => Promise<void>
  downloadFiles: (key: string) => void
  t: (key: string, args?: any) => string
}

export function useFileDownloadSelection({ items, selectedIds, clearSelection, downloadEach, downloadFiles, t }: FileDownloadSelection) {
  const { loading: downloadLoading, mutate, onDone } = initMutation({ document: setTempValueGQL }, showActionError)
  onDone(result => {
    downloadFiles(result.data.setTempValue.key)
    clearSelection()
  })

  function selectedItems() {
    const ids = new Set(selectedIds.value)
    const selected = items.value.filter(item => ids.has(item.id))
    if (!selected.length) toast(t('select_first'), 'error')
    return selected
  }

  async function downloadSelectedItems() {
    const selected = selectedItems()
    if (!selected.length) return
    await downloadEach(selected)
    clearSelection()
  }

  function downloadZipItems() {
    if (!selectedItems().length) return
    mutate({ key: generateRecordId(), value: JSON.stringify(selectedIds.value.map(path => ({ path }))) })
  }

  return { downloadLoading, downloadSelectedItems, downloadZipItems }
}
