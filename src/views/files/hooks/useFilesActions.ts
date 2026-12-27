import { showActionError } from '@/hooks/show-action-error'
import { defineAsyncComponent, type Ref, type ComputedRef } from 'vue'
import { fileNameError, isZipPath, type IFile } from '@/lib/file'
import type { IFileFilter } from '@/lib/interfaces'
import { openModal, promptModal } from '@/components/modal'
import EditValueModal from '@/components/EditValueModal.vue'
import type { ShareOptionsDecision } from '@/components/ShareOptionsModal.vue'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { shareExpiresAt } from '@/lib/share-options'
import { useFileDownloadSelection, type FileDownloadSelection } from '@/hooks/file-download-selection'
import { initMutation, addFavoriteFolderGQL, createShareGQL, trashFilesGQL } from '@/lib/api/mutation'
import { useFilesTrash } from './useFilesTrash'
import emitter from '@/plugins/eventbus'
import toast from '@/components/toaster'

const ShareOptionsModal = defineAsyncComponent(() => import('@/components/ShareOptionsModal.vue'))

interface UseFilesActionsOptions extends FileDownloadSelection {
  total: Ref<number>
  filter: IFileFilter
  rootDir: ComputedRef<string>
  fetch: () => void
  createPath: Ref<string>
  createVariables: (value: string) => any
  createMutation: () => any
  renameItem: Ref<IFile | undefined>
  renameMutation: () => any
  renameVariables: (value: string) => any
  renameDone: (newName: string) => boolean
}

export function useFilesActions(opts: UseFilesActionsOptions) {
  const {
    items, total, selectedIds, clearSelection, filter, rootDir,
    t, fetch,
    createPath, createVariables, createMutation,
    renameItem, renameMutation, renameVariables, renameDone,
  } = opts

  const downloads = useFileDownloadSelection(opts)

  const { mutate: addFavoriteFolderMutation, onDone: addFavDone } = initMutation({
    document: addFavoriteFolderGQL,
  }, showActionError)
  addFavDone(() => emitter.emit('refetch_favorite_folders'))

  const onDeleted = (files: IFile[]) => {
    const removedIds = new Set(files.map((file) => file.id))
    const remaining = items.value.filter((item) => !removedIds.has(item.id))
    const removed = items.value.length - remaining.length
    if (removed) {
      items.value = remaining
      total.value -= removed
    }
  }

  const { mutate: trashFiles } = initMutation({ document: trashFilesGQL }, showActionError)
  const { trashingIds, collapsingIds, bulkTrashing, isTrashing, startTrash } = useFilesTrash({ t, mutate: trashFiles, onDeleted, refresh: fetch })

  const trashItems = () => {
    if (bulkTrashing.value || isZipPath(filter.parent)) return
    const selected = items.value.filter((it) => selectedIds.value.includes(it.id) && !isTrashing(it.id))
    if (selected.length === 0) { toast(t('select_first'), 'error'); return }
    return startTrash(selected, { bulk: true })
  }

  const trashItem = (item: IFile) => {
    if (isTrashing(item.id)) return
    startTrash([item])
  }

  const { mutate: createShare } = initMutation({ document: createShareGQL }, showActionError)
  const shareLinkItem = (item: IFile) => shareItems([item])
  const shareSelectedItems = () => {
    const ids = new Set(selectedIds.value)
    return shareItems(items.value.filter(item => ids.has(item.id)))
  }

  async function shareItems(files: IFile[]) {
    if (!files.length || isZipPath(filter.parent) || files.some(item => isTrashing(item.id))) return
    const context = getGraphqlContextKey()
    await promptModal(ShareOptionsModal, {
      path: files[0].path,
      initialName: files.length > 1 ? t('folder_card_items', { n: files.length }) : undefined,
      async createLink(draft: ShareOptionsDecision) {
        if (context !== getGraphqlContextKey()) return
        const result = await createShare({
          input: {
            name: draft.name,
            password: '',
            expiresAt: shareExpiresAt(draft.expiryHours),
            readOnly: true,
            data: files.map(item => ({ virtualPath: `/${item.name}`, realPath: item.path, isDir: item.isDir })),
          },
        })
        return result?.data?.createShare?.url
      },
    })
  }

  const renameItemClick = (item: IFile) => {
    renameItem.value = item
    openModal(EditValueModal, {
      title: t('rename'), placeholder: t('name'), value: item.name,
      validate: fileNameError,
      mutation: renameMutation, getVariables: renameVariables, done: renameDone,
    })
  }

  const createDir = () => {
    createPath.value = filter.parent
    openModal(EditValueModal, {
      title: t('create_folder'), placeholder: t('name'),
      validate: fileNameError,
      mutation: createMutation, getVariables: createVariables,
    })
  }

  const addToFavoritesClick = (item: IFile) => {
    if (!item.isDir) return
    addFavoriteFolderMutation({ rootPath: rootDir.value, fullPath: item.path })
  }

  return {
    ...downloads, trashItems, trashItem,
    trashingIds, collapsingIds, bulkTrashing, isTrashing,
    shareLinkItem, shareSelectedItems, renameItemClick, createDir, addToFavoritesClick, onDeleted,
  }
}
