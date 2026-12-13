import { onDeactivated, onUnmounted, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import FileTransferModal, { type FileDestination } from '../FileTransferModal.vue'
import { promptModal } from '@/components/modal'
import toast from '@/components/toaster'
import { showActionError } from '@/hooks/show-action-error'
import { waitForFileTask } from '@/lib/api/file-tasks'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { copyFilesGQL, initMutation, moveFilesGQL } from '@/lib/api/mutation'
import type { IFile } from '@/lib/file'
import { getDirFromPath } from '@/lib/file-path'
import type { IFileFilter } from '@/lib/interfaces'

export function useFileTransfer(
  items: Ref<IFile[]>, selectedIds: Ref<string[]>, clearSelection: () => void,
  filter: IFileFilter, isActive: Ref<boolean>, refresh: () => void,
) {
  const { t } = useI18n()
  let activation = 0
  function leave() { activation++ }
  onDeactivated(leave)
  onUnmounted(leave)

  async function transfer(action: 'copy' | 'move' | 'duplicate', item?: IFile) {
    const selected = new Set(selectedIds.value)
    const files = item ? [item] : items.value.filter(file => selected.has(file.id))
    if (!files.length) return
    const owner = getGraphqlContextKey()
    const page = activation
    const current = () => isActive.value && page === activation && owner === getGraphqlContextKey()
    const move = action === 'move'
    const src = files.map(file => file.path)
    const destination = action === 'duplicate' ? { dstDir: getDirFromPath(src[0]) } : await promptModal<FileDestination | undefined>(FileTransferModal, {
      title: t(move ? 'move_to' : 'copy_to'),
      description: t('x_selected', { count: files.length.toLocaleString() }),
      initialPath: filter.parent,
      action, directories: files.filter(file => file.isDir).map(file => file.path),
    })
    if (!destination?.dstDir || !current()) return
    const mutation = initMutation({ document: move ? moveFilesGQL : copyFilesGQL }, showActionError)
    const result = await mutation.mutate({ src, ...destination })
    const receipt = move ? result?.data?.moveFiles : result?.data?.copyFiles
    if (!receipt || !current()) return
    if (!item && selectedIds.value.length === selected.size && selectedIds.value.every(id => selected.has(id))) clearSelection()
    try {
      const task = await waitForFileTask(receipt)
      if (current() && task.status === 'ERROR') toast(t(task.error), 'error')
    } catch (error) {
      if (current()) showActionError(error)
    } finally {
      if (current()) refresh()
    }
  }

  return {
    copyItems: () => transfer('copy'),
    moveItems: () => transfer('move'),
    copyItem: (item: IFile) => transfer('copy', item),
    moveItem: (item: IFile) => transfer('move', item),
    duplicateItem: (item: IFile) => transfer('duplicate', item),
  }
}
