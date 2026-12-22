import { chatContentInput } from '@/lib/chat/chat-content'
import { showActionError } from '@/hooks/show-action-error'
import { addUploadTaskAndWait, removeUpload } from '@/lib/upload/upload-queue'
import { deleteChatItemsGQL, sendChatItemsGQL, initMutation } from '@/lib/api/mutation'
import type { IChatItem } from '@/lib/interfaces'
import type { IUploadItem } from '@/stores/temp'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { gqlFetch } from '@/lib/api/gql-client'

interface IChatTask {
  chatId: string
  dispose: () => void
  submission?: Promise<unknown>
}

const activeTasks = new Map<string, IChatTask>()

export const useTasks = () => {
  function cancel(id: string) {
    const task = activeTasks.get(id)
    if (!task) return
    activeTasks.delete(id)
    task.dispose()
    return task
  }

  return {
    register(item: IChatItem, dispose: () => void) {
      activeTasks.set(item.id, { chatId: item.toId, dispose })
    },
    async enqueue(item: IChatItem, uploads: IUploadItem[], onUploaded: () => boolean) {
      try {
        await Promise.all(uploads.filter(upload => !upload.fileHash).map(upload => addUploadTaskAndWait(upload, false)))
      } catch (error) {
        for (const upload of uploads) removeUpload(upload.id)
        throw error
      }

      const content = item.content
      if (content.__typename !== 'ChatMessageContent') throw new Error('Message content required')
      const items = content.items.map(({ type, attachment }, index) => {
        const upload = uploads[index]!
        if (!upload.fileHash) throw new Error(`Upload completed without a file hash: ${upload.file.name}`)
        return { type, attachment: { ...attachment, uri: 'fid:' + upload.fileHash } }
      })
      if (!onUploaded()) return
      const task = activeTasks.get(item.id)
      const submission = gqlFetch<GqlResultType<'sendChatItemsGQL'>>(sendChatItemsGQL, {
        id: item.id, targets: [item.toId],
        content: chatContentInput({ ...content, items }),
      }, { dedupe: false })
      if (task) task.submission = submission
      const res = await submission
      const sent = res.data?.sendChatItems?.[0]
      if (sent?.id !== item.id) throw new Error('sendChatItems did not confirm the message ID')
      return sent
    },
    cancel,
    cancelByChatId(chatId: string) {
      for (const [id, task] of activeTasks) {
        if (task.chatId === chatId) cancel(id)
      }
    },
  }
}

export async function clearChatMessages(chatId: string, cancelByChatId: (chatId: string) => void) {
  cancelByChatId(chatId)
  const { mutate: deleteItems } = initMutation({ document: deleteChatItemsGQL }, showActionError)
  await deleteItems({ query: chatId })
}
