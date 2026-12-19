import { computed, reactive, ref } from 'vue'
import type { IFile } from '@/lib/file'
import toast from '@/components/toaster'
import { waitForFileTask } from '@/lib/api/file-tasks'

export const FILE_TRASH_COLLAPSE_MS = 220

interface UseFilesTrashOptions {
  t: (key: string, args?: any) => string
  mutate: (variables?: any) => Promise<any>
  onDeleted: (files: IFile[]) => void
  refresh: () => void
}

export function useFilesTrash(opts: UseFilesTrashOptions) {
  const trashingIds = reactive(new Map<string, 'row' | 'bulk'>())
  const collapsingIds = ref<string[]>([])
  const bulkTrashing = computed(() => [...trashingIds.values()].includes('bulk'))

  const isTrashing = (id: string) => trashingIds.has(id) || collapsingIds.value.includes(id)

  const startTrash = async (files: IFile[], options?: { bulk?: boolean }) => {
    if (files.length === 0) return
    const ids = files.map((f) => f.id)
    for (const id of ids) trashingIds.set(id, options?.bulk ? 'bulk' : 'row')
    let result: any
    let done = false
    try {
      result = await opts.mutate({ paths: files.map((it) => it.path) })
      const receipt = result?.data?.trashFiles
      if (receipt) {
        const task = await waitForFileTask(receipt)
        if (!task) return opts.refresh()
        done = task.status === 'DONE' && task.completedPaths.length === files.length
      }
    } catch {
    } finally {
      for (const id of ids) trashingIds.delete(id)
    }
    if (done) {
      collapsingIds.value = [...collapsingIds.value, ...ids]
      setTimeout(() => {
        opts.onDeleted(files)
        collapsingIds.value = collapsingIds.value.filter((id) => !ids.includes(id))
      }, FILE_TRASH_COLLAPSE_MS)
    } else {
      opts.refresh()
      if (result) toast(opts.t('trash_failed_name', { name: files.map((f) => f.name).join(', ') }), 'error')
    }
  }

  return { trashingIds, collapsingIds, bulkTrashing, isTrashing, startTrash }
}
