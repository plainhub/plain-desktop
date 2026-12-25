import { ref, type Ref } from 'vue'
import { promptModal } from '@/components/modal'
import { showActionError } from '@/hooks/show-action-error'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { createShareGQL, initMutation, sendChatItemsGQL } from '@/lib/api/mutation'
import { directoryPathKey, getFileName, normalizeDirectoryPath } from '@/lib/file-path'
import ShareOptionsModal, { type ShareOptionsDecision } from '@/components/ShareOptionsModal.vue'
import { generateRecordId } from '@/lib/record-id.generated'
import { shareExpiresAt } from '@/lib/share-options'

export function useChatFolderShare(chatId: Readonly<Ref<string>>) {
  const sharingFolder = ref(false)
  const { mutate: createShare } = initMutation({ document: createShareGQL }, showActionError)
  const { mutate: sendChatItems } = initMutation({ document: sendChatItemsGQL }, showActionError)

  async function shareFolder() {
    if (sharingFolder.value) return
    const target = chatId.value
    const context = getGraphqlContextKey()
    const sameChat = () => chatId.value === target && getGraphqlContextKey() === context
    sharingFolder.value = true
    try {
      const { default: DirectoryPickerModal } = await import('@/components/DirectoryPickerModal.vue')
      let path = await promptModal<string | undefined>(DirectoryPickerModal, { allowRoot: false })
      let initialName: string | undefined
      let initialExpiryHours: number | undefined
      while (path && sameChat()) {
        const draft = await promptModal<ShareOptionsDecision | undefined>(ShareOptionsModal, { path, initialName, initialExpiryHours })
        if (!draft || !sameChat()) return
        if (draft.type === 'confirm') {
          const expiresAt = shareExpiresAt(draft.expiryHours)
          const result = await createShare({ input: {
            name: draft.name, password: '', readOnly: true, expiresAt,
            data: [{ realPath: path, virtualPath: '/' + getFileName(normalizeDirectoryPath(path)), isDir: true }],
          } })
          const shareId = result?.data?.createShare?.id
          if (shareId && sameChat()) await sendChatItems({ id: generateRecordId(), targets: [target], content: { share: { shareId } } })
          return
        }
        const nextPath = await promptModal<string | undefined>(DirectoryPickerModal, { allowRoot: false, initialPath: path }) ?? path
        initialName = directoryPathKey(nextPath) === directoryPathKey(path) ? draft.name : undefined
        initialExpiryHours = draft.expiryHours
        path = nextPath
      }
    } finally {
      sharingFolder.value = false
    }
  }

  return { sharingFolder, shareFolder }
}
