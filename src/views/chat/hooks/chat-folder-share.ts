import { ref, type Ref } from 'vue'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import { promptModal } from '@/components/modal'
import { showActionError } from '@/hooks/show-action-error'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { initMutation, sendFolderShareGQL } from '@/lib/api/mutation'
import { directoryPathKey } from '@/lib/file-path'
import FolderShareModal from '../components/FolderShareModal.vue'

export type FolderShareDecision = { type: 'send' | 'reselect'; name: string; expiryHours: number }

export function useChatFolderShare(chatId: Readonly<Ref<string>>) {
  const sharingFolder = ref(false)
  const { mutate } = initMutation({ document: sendFolderShareGQL }, showActionError)

  async function shareFolder() {
    if (sharingFolder.value) return
    const target = chatId.value
    const context = getGraphqlContextKey()
    const sameChat = () => chatId.value === target && getGraphqlContextKey() === context
    sharingFolder.value = true
    try {
      let path = await promptModal<string | undefined>(DirectoryPickerModal, { allowRoot: false })
      let initialName: string | undefined
      let initialExpiryHours: number | undefined
      while (path && sameChat()) {
        const draft = await promptModal<FolderShareDecision | undefined>(FolderShareModal, { path, initialName, initialExpiryHours })
        if (!draft || !sameChat()) return
        if (draft.type === 'send') {
          const expiresAt = draft.expiryHours ? new Date(Date.now() + draft.expiryHours * 3_600_000).toISOString() : null
          await mutate({ targets: [target], path, name: draft.name, expiresAt })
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
