import { showActionError } from '@/hooks/show-action-error'
import type { Ref, ComputedRef } from 'vue'
import { fileNameError, isZipPath, type IFile } from '@/lib/file'
import type { IFileFilter } from '@/lib/interfaces'
import { openModal, promptModal } from '@/components/modal'
import EditValueModal from '@/components/EditValueModal.vue'
import ShareOptionsModal, { type ShareOptionsDecision } from '@/components/ShareOptionsModal.vue'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { shareExpiresAt } from '@/lib/share-options'
import { useFileDownloadSelection, type FileDownloadSelection } from '@/hooks/file-download-selection'
import { getFileUrlByPath } from '@/lib/api/file'
import { initMutation, addFavoriteFolderGQL, createShareGQL, trashFilesGQL } from '@/lib/api/mutation'
import { useFilesTrash } from './useFilesTrash'
import emitter from '@/plugins/eventbus'
import toast from '@/components/toaster'
import { copyTextToClipboard } from '@/lib/clipboard'

interface UseFilesActionsOptions extends FileDownloadSelection {
  total: Ref<number>
  filter: IFileFilter
  rootDir: ComputedRef<string>
  urlTokenKey: Ref<Uint8Array | null>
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
    items, total, selectedIds, clearSelection, filter, rootDir, urlTokenKey,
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
  const copyLink = async (url: string) => {
    const ok = await copyTextToClipboard(url)
    toast(ok ? t('link_copied') : t('copy_failed'), ok ? undefined : 'error')
  }

  const copyLinkItem = (item: IFile) => copyLink(getFileUrlByPath(urlTokenKey.value, item.path))

  const { mutate: createShare } = initMutation({ document: createShareGQL }, showActionError)
  const shareLinkItem = async (item: IFile) => {
    const context = getGraphqlContextKey()
    const draft = await promptModal<ShareOptionsDecision | undefined>(ShareOptionsModal, { path: item.path, file: true })
    if (draft?.type !== 'confirm' || context !== getGraphqlContextKey()) return
    const result = await createShare({
      input: {
        name: draft.name,
        password: '',
        expiresAt: shareExpiresAt(draft.expiryHours),
        readOnly: true,
        data: [{ virtualPath: `/${item.name}`, realPath: item.path, isDir: false }],
      },
    })
    if (result?.data?.createShare?.url) await copyLink(result.data.createShare.url)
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
      .then(result => { if (result) toast(t('added')) })
  }

  return {
    ...downloads, trashItems, trashItem,
    trashingIds, collapsingIds, bulkTrashing, isTrashing,
    copyLinkItem, shareLinkItem, renameItemClick, createDir, addToFavoritesClick, onDeleted,
  }
}
