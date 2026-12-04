import { showActionError } from '@/hooks/show-action-error'
import { chatContentInput } from '@/lib/chat/chat-content'
import { ref, shallowRef, watch, onUnmounted, type ComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { initQuery, chatItemsGQL } from '@/lib/api/query'
import { sendChatItemsGQL, deleteChatItemGQL, retryChatItemGQL, initMutation } from '@/lib/api/mutation'
import toast from '@/components/toaster'
import type { IChatItem } from '@/lib/interfaces'
import type { ChatTextFormat } from '@/lib/chat/message-draft'
import { ChatStatus } from '@/lib/status'
import { useTasks } from './chat'
import { useChatSubscriptions } from './chat-subscriptions'
import { normalizeChatItem } from './chat-subscriptions'

export function useChatMessages(chatId: ComputedRef<string>) {
  const { t } = useI18n()
  const scrollContainer = ref<HTMLDivElement>()
  // shallowRef: items are treated as immutable — every mutation replaces the
  // array (or the item object) so a full-conversation list never pays deep
  // reactivity proxy cost.
  const chatItems = shallowRef<IChatItem[]>([])
  const { cancel: cancelTask } = useTasks()
  const deleteId = ref('')
  let initialized = false
  let isMounted = true

  function scrollBottom() {
    const div = scrollContainer.value
    if (!div) return
    setTimeout(() => { div.scrollTop = div.scrollHeight }, 100)
  }

  const { loading, refetch } = initQuery({
    handle: async (data: any, error: string) => {
      if (error) {
        toast(t(error), 'error')
      } else if (data) {
        chatItems.value = data.chatItems.map(normalizeChatItem).reverse()
        if (!initialized) { scrollBottom(); initialized = true }
      }
    },
    document: chatItemsGQL,
    variables: () => ({ query: chatId.value }),
  })

  const { mutate: sendMutate, loading: sendLoading } = initMutation({ document: sendChatItemsGQL })

  const { mutate: deleteItem, loading: deleteLoading, onDone: deleteDone } = initMutation({
    document: deleteChatItemGQL,
  }, showActionError)
  deleteDone(() => {
    chatItems.value = chatItems.value.filter((i) => i.id !== deleteId.value)
  })

  const { mutate: retryMutate } = initMutation({ document: retryChatItemGQL }, showActionError)

  async function send(text: string, format: ChatTextFormat) {
    if (!text.trim()) return false
    const toId = chatId.value
    const content = chatContentInput({ __typename: 'ChatMessageContent', text, format, items: [], linkPreviews: [] })
    const response = await sendMutate({ targets: [toId], content })
    const sent = response?.data?.sendChatItems
    if (isMounted && toId === chatId.value) {
      if (sent?.length) {
        const existingIds = new Set(chatItems.value.map(item => item.id))
        chatItems.value = [...chatItems.value, ...sent.map(normalizeChatItem).filter((item: IChatItem) => !existingIds.has(item.id))]
        scrollBottom()
      } else {
        toast(t('send_failed'), 'error')
      }
    }
    return !!sent?.length
  }

  async function retryMessage(id: string) {
    const item = chatItems.value.find((i) => i.id === id)
    if (!item || id.startsWith('new_')) return
    chatItems.value = chatItems.value.map((i) => i.id === id ? { ...i, status: ChatStatus.PENDING } : i)
    const r = await retryMutate({ id })
    if (r?.data?.retryChatItem) {
      const updated = normalizeChatItem(r.data.retryChatItem)
      chatItems.value = chatItems.value.map((i) => i.id === id ? { ...i, ...updated } : i)
    } else {
      chatItems.value = chatItems.value.map((i) => i.id === id ? { ...i, status: ChatStatus.FAILED } : i)
    }
  }

  function deleteMessage(id: string) {
    if (id.startsWith('new_')) {
      chatItems.value = chatItems.value.filter((i) => i.id !== id)
      cancelTask(id)
      return
    }
    deleteId.value = id
    deleteItem({ id })
    cancelTask(id)
  }

  async function clearMessages() {
    const ids = chatItems.value.filter((i) => !i.id.startsWith('new_')).map((i) => i.id)
    for (const id of ids) {
      cancelTask(id)
      deleteId.value = id
      await deleteItem({ id })
    }
  }

  // Real-time event bus handlers for message CRUD
  useChatSubscriptions(chatId, chatItems, scrollBottom)

  watch(chatId, () => {
    if (!isMounted) return
    initialized = false
    chatItems.value = []
    scrollBottom()
  })

  onUnmounted(() => {
    isMounted = false
  })

  return {
    chatItems, loading, sendLoading, deleteLoading,
    scrollContainer, scrollBottom,
    send, retryMessage, deleteMessage, clearMessages, refetch,
  }
}
