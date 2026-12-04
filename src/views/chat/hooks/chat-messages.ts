import { showActionError } from '@/hooks/show-action-error'
import { ref, shallowRef, watch, onUnmounted, type ComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { initQuery, chatItemsGQL } from '@/lib/api/query'
import { deleteChatItemGQL, retryChatItemGQL, initMutation } from '@/lib/api/mutation'
import toast from '@/components/toaster'
import type { IChatItem } from '@/lib/interfaces'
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
  const { cancel, cancelByChatId } = useTasks()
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

  const { mutate: deleteItem, loading: deleteLoading, onDone: deleteDone } = initMutation({
    document: deleteChatItemGQL,
  }, showActionError)
  deleteDone(() => {
    chatItems.value = chatItems.value.filter((i) => i.id !== deleteId.value)
  })

  const { mutate: retryMutate } = initMutation({ document: retryChatItemGQL }, showActionError)

  async function retryMessage(id: string) {
    const item = chatItems.value.find((i) => i.id === id)
    if (!item || item.status === ChatStatus.PENDING) return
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
      cancel(id)
      return
    }
    deleteId.value = id
    deleteItem({ id })
  }

  async function clearMessages() {
    cancelByChatId(chatId.value)
    const ids = chatItems.value.map((i) => i.id)
    for (const id of ids) {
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
    chatItems, loading, deleteLoading,
    scrollContainer, scrollBottom,
    retryMessage, deleteMessage, clearMessages, refetch,
  }
}
