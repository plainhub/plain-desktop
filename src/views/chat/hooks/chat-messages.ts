import { showActionError } from '@/hooks/show-action-error'
import { ref, shallowRef, watch, onUnmounted, type ComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { initQuery, chatItemsGQL } from '@/lib/api/query'
import { deleteChatItemsGQL, updateChatItemGQL, retryChatItemGQL, initMutation } from '@/lib/api/mutation'
import { buildQuery } from '@/lib/search'
import { editableChatText } from '@/lib/chat/editable-chat-text'
import { gqlFetch, getGraphqlContextKey } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import toast from '@/components/toaster'
import type { IChatItem } from '@/lib/interfaces'
import { ChatStatus } from '@/lib/status'
import { useTasks } from './chat'
import { useChatSubscriptions } from './chat-subscriptions'
import { normalizeChatItem } from './chat-subscriptions'

export function useChatMessages(chatId: ComputedRef<string>, messageId?: ComputedRef<string>) {
  const { t } = useI18n()
  const scrollContainer = ref<HTMLDivElement>()
  // shallowRef: items are treated as immutable — every mutation replaces the
  // array (or the item object) so a full-conversation list never pays deep
  // reactivity proxy cost.
  const chatItems = shallowRef<IChatItem[]>([])
  const { cancel, cancelByChatId } = useTasks()
  const pageSize = 200
  let history = new Set<string>()
  let separated = false
  let hasOlder = false
  const inWindow = (item: IChatItem) => !separated || history.has(item.id)
  let initialized = false
  let isMounted = true

  function scrollBottom() {
    const div = scrollContainer.value
    if (!div) return
    setTimeout(() => { if (!messageId?.value) div.scrollTop = div.scrollHeight }, 100)
  }

  const { loading, refetch } = initQuery({
    handle: async (data: any, error: string) => {
      if (error) {
        toast(t(error), 'error')
      } else if (data) {
        history = new Set()
        separated = false
        hasOlder = data.chatItems.length === pageSize
        chatItems.value = data.chatItems.map(normalizeChatItem).reverse()
        if (!initialized) { if (!messageId?.value) scrollBottom(); initialized = true }
      }
    },
    document: chatItemsGQL,
    variables: () => ({ query: chatId.value }),
  })

  function resetWindow() {
    if (!history.size) return
    chatItems.value = chatItems.value.filter(item => !history.has(item.id))
    history = new Set()
    separated = false
    hasOlder = true
  }

  async function readWindow(direction: 'around' | 'before' | 'after', id: string, active: () => boolean) {
    const target = chatId.value
    const context = getGraphqlContextKey()
    const previous = history
    const query = target + ' ' + buildQuery([{ name: direction, op: '', value: id }])
    const result = await gqlFetch<GqlResultType<'chatItemsGQL'>>(chatItemsGQL, { query, offset: 0, limit: pageSize })
    if (!isMounted || !active() || chatId.value !== target || getGraphqlContextKey() !== context || history !== previous) return
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    const page = result.data.chatItems
    if (!page.length) {
      if (direction === 'around') return 0
      if (!chatItems.value.some(item => item.id === id)) return loadAdjacent(direction, active)
      if (direction === 'before') hasOlder = false
      return 0
    }
    const latest: IChatItem[] = []
    const older: IChatItem[] = []
    const existing = new Set<string>()
    for (const item of chatItems.value) {
      existing.add(item.id)
      if (history.has(item.id)) older.push(item)
      else latest.push(item)
    }
    const added = page.filter(item => !existing.has(item.id)).map(normalizeChatItem).reverse()
    if (direction !== 'before') separated = latest.length > 0 && added.length === page.length
    if (direction !== 'after') hasOlder = page.length === pageSize
    const rows = direction === 'after' ? [...older, ...added] : [...added, ...older]
    history = new Set(rows.map(item => item.id))
    chatItems.value = [...rows, ...latest]
    return added.length
  }

  async function loadThroughMessage(id: string, active: () => boolean) {
    if (!active() || chatItems.value.some(item => item.id === id && inWindow(item))) return
    resetWindow()
    if (!hasOlder || chatItems.value.some(item => item.id === id)) return
    await readWindow('around', id, active)
  }

  async function loadAdjacent(direction: 'before' | 'after', active: () => boolean): Promise<number | undefined> {
    if (!active() || !(direction === 'before' ? hasOlder : separated)) return
    const edge = direction === 'before' ? chatItems.value[0] : chatItems.value.findLast(inWindow)
    if (edge) return readWindow(direction, edge.id, active)
  }

  if (messageId) watch(messageId, id => { if (!id) resetWindow() })

  const { mutate: deleteItem, loading: deleteLoading } = initMutation({
    document: deleteChatItemsGQL,
  }, showActionError)
  async function deleteSelected(ids: string[]) {
    if (!ids.length || ids.some(id => !id.trim() || id.includes(','))) return
    const query = buildQuery([{ name: 'ids', op: '=', value: ids.join(',') }])
    const result = await deleteItem({ query })
    if (result?.data?.deleteChatItems) {
      const removed = new Set(ids)
      chatItems.value = chatItems.value.filter(item => !removed.has(item.id))
    }
  }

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

  const { mutate: saveText } = initMutation({ document: updateChatItemGQL }, showActionError)
  async function editMessage(id: string, text: string): Promise<boolean> {
    const item = chatItems.value.find((row) => row.id === id)
    if (!item || item.content.__typename !== 'ChatMessageContent' || !editableChatText(item) || !text.trim()) return false
    const target = chatId.value
    const context = getGraphqlContextKey()
    const result: { data?: GqlResultType<'updateChatItemGQL'> } | undefined = await saveText({ id, content: { message: { text, format: item.content.format, items: item.content.items } } })
    const edit = result?.data?.updateChatItem
    if (!edit) return false
    if (isMounted && chatId.value === target && getGraphqlContextKey() === context) {
      const updated = normalizeChatItem(edit)
      chatItems.value = chatItems.value.map((row) => row.id === id ? updated : row)
    }
    return true
  }

  async function deleteMessage(id: string) {
    const stored = chatItems.value.some(row => row.id === id)
    const task = cancel(id)
    if (task && !stored) {
      if (!task.submission) return
      // The backend may have committed the message before the request failed.
      await task.submission.catch(() => {})
    }
    return deleteSelected([id])
  }

  async function clearMessages() {
    cancelByChatId(chatId.value)
    const ids = chatItems.value.map((i) => i.id)
    await deleteSelected(ids)
  }

  // Real-time event bus handlers for message CRUD
  useChatSubscriptions(chatId, chatItems, scrollBottom)

  watch(chatId, () => {
    if (!isMounted) return
    initialized = false
    resetWindow()
    chatItems.value = []
    hasOlder = false
    scrollBottom()
  })

  onUnmounted(() => {
    isMounted = false
  })

  return {
    chatItems, loading, deleteLoading,
    scrollContainer, scrollBottom, loadThroughMessage, loadAdjacent, inWindow,
    retryMessage, deleteMessage, editMessage, clearMessages, refetch,
  }
}
