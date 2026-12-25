import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { onActivated, onDeactivated, ref, computed, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { replacePath } from '@/plugins/router'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import { useSmsStore } from '@/stores/sms'
import { smsConversationQueryKey } from '@/lib/sms-conversation-sync'
import type { ISmsConversation } from '@/lib/interfaces'
import { storeToRefs } from 'pinia'
import { openModal } from '@/components/modal'
import SendSmsModal from '@/views/messages/SendSmsModal.vue'
import ExportSmsModal from '@/views/messages/ExportSmsModal.vue'
import { decodeBase64 } from '@/lib/strutil'
import { sortByName } from '@/lib/array'
import { useContactName } from '@/hooks/contacts'
import { useSelectable } from '@/hooks/list'
import type { IData } from '@/lib/interfaces'
import type { Ref } from 'vue'
import emitter from '@/plugins/eventbus'
import { createSmsNotificationRefresh } from '@/hooks/sms-notification-refresh'

export const sortItems = [
  { label: 'sort_by.date_desc', value: 'DATE_DESC' },
  { label: 'sort_by.date_asc', value: 'DATE_ASC' },
]

export function useMessagesSidebar() {
  const mainStore = useMainStore()
  const { app, urlTokenKey } = storeToRefs(useTempStore())
  const route = useRoute()
  const smsStore = useSmsStore()
  const { conversations, noMore, listError, displayedQuery } = storeToRefs(smsStore)

  const isArchived = computed(() => route.path.startsWith('/messages/archived'))
  const query = computed(() => decodeBase64(route.query.q?.toString() ?? ''))
  const requestedQuery = computed(() => smsConversationQueryKey(isArchived.value, query.value))
  const switching = computed(() => displayedQuery.value !== requestedQuery.value)
  const loading = computed(() => isArchived.value ? smsStore.archivedLoading : smsStore.normalLoading)

  const sortMenuVisible = ref(false)
  const { loadContacts, getConversationDisplayName } = useContactName()

  const sortedConversations = computed(() => {
    if (isArchived.value) return conversations.value
    const list = [...conversations.value]
    switch (mainStore.conversationSortBy) {
      case 'DATE_ASC':
        return list.sort((a, b) => new Date(a.lastMessageAt).getTime() - new Date(b.lastMessageAt).getTime())
      case 'NAME_ASC':
        return sortByName(list, getConversationDisplayName)
      case 'NAME_DESC':
        return sortByName(list, getConversationDisplayName).reverse()
      default:
        return list.sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime())
    }
  })

  const selectable = useSelectable(sortedConversations as unknown as Ref<IData[]>)

  // Initialize from store's current value (handles component remount without keep-alive)
  selectable.total.value = smsStore.conversationCount
  watch(() => smsStore.conversationCount, (count) => {
    selectable.total.value = count
  })

  function loadMore() {
    if (switching.value || noMore.value || loading.value) return
    smsStore.fetchMoreConversations()
  }

  function openConversation(item: ISmsConversation) {
    if (switching.value) return
    if (isArchived.value) {
      replacePath(mainStore, `/messages/archived/${item.id}`)
      return
    }
    const query = route.query.q
    const path = query ? `/messages/${item.id}?q=${query}` : `/messages/${item.id}`
    replacePath(mainStore, path)
  }

  function openSendSms() { openModal(SendSmsModal, { number: '', body: '' }) }

  function openExport() {
    openModal(ExportSmsModal, { query: '', contactName: '', urlTokenKey: urlTokenKey.value })
  }

  const isActive = ref(false)

  function archiveConversations(ids: string[]) {
    if (switching.value) return
    smsStore.archiveConversations(ids)
    selectable.clearSelection()
  }

  function unarchiveConversations(ids: string[]) {
    if (switching.value) return
    smsStore.unarchiveConversations(ids)
    selectable.clearSelection()
  }

  let previousQuery: string | undefined
  function applyRouteQuery(force = false) {
    if (route.path !== '/messages' && !route.path.startsWith('/messages/')) return
    if (previousQuery !== undefined && previousQuery !== requestedQuery.value) {
      selectable.clearSelection()
      sortMenuVisible.value = false
    }
    previousQuery = requestedQuery.value
    let conversationsRequest: Promise<void>
    if (isArchived.value) {
      conversationsRequest = smsStore.fetchArchived(force)
    } else {
      conversationsRequest = smsStore.fetchConversations(query.value, true, force)
    }
    return Promise.all([conversationsRequest, smsStore.fetchCounts(force)])
  }

  let smsSentTimer: ReturnType<typeof setTimeout> | undefined
  const smsSentHandler = () => {
    if (smsSentTimer) clearTimeout(smsSentTimer)
    smsSentTimer = setTimeout(() => { smsSentTimer = undefined; applyRouteQuery(true) }, 1500)
  }
  const accessUpdatedHandler = () => applyRouteQuery(true)
  const notificationRefresh = createSmsNotificationRefresh(() => applyRouteQuery(true), () => loadContacts(true))

  watch(() => route.query.q, async () => {
    if (!isActive.value || isArchived.value) return
    await nextTick()
    if (isActive.value && !isArchived.value) applyRouteQuery(true)
  })
  let stopPermissionsUpdated: (() => void) | undefined

  onActivated(() => {
    isActive.value = true
    loadContacts(true)
    applyRouteQuery(true)
    emitter.on('sms_sent' as any, smsSentHandler)
    stopPermissionsUpdated = graphqlSubscriptions.subscribe('accessUpdated', accessUpdatedHandler)
    notificationRefresh.subscribe()
  })

  onDeactivated(() => {
    isActive.value = false
    emitter.off('sms_sent' as any, smsSentHandler)
    stopPermissionsUpdated?.()
    notificationRefresh.unsubscribe()
    if (smsSentTimer) clearTimeout(smsSentTimer)
    smsSentTimer = undefined
  })

  return {
    mainStore, app, route, isArchived,
    sortMenuVisible, noMore, conversations, sortedConversations, loading, listError, displayedQuery, switching,
    getConversationDisplayName,
    loadMore, openConversation, openSendSms, openExport,
    archiveConversations, unarchiveConversations,
    ...selectable,
  }
}
