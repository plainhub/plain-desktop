import { ref, type Ref } from 'vue'
import toast from '@/components/toaster'
import { showActionError } from '@/hooks/show-action-error'
import type { IFile } from '@/lib/file'

export interface FileDownloadSelection {
  items: Ref<IFile[]>
  selectedIds: Ref<string[]>
  clearSelection: () => void
  downloadEach: (items: IFile[]) => Promise<void>
  downloadFiles: (paths: string[]) => void | Promise<void>
  t: (key: string, args?: any) => string
}

export function useFileDownloadSelection({ items, selectedIds, clearSelection, downloadEach, downloadFiles, t }: FileDownloadSelection) {
  const downloadLoading = ref(false)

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

  async function downloadZipItems() {
    if (!selectedItems().length) return
    downloadLoading.value = true
    try {
      await downloadFiles([...selectedIds.value])
      clearSelection()
    } catch (error) {
      showActionError(error)
    } finally {
      downloadLoading.value = false
    }
  }

  return { downloadLoading, downloadSelectedItems, downloadZipItems }
}
