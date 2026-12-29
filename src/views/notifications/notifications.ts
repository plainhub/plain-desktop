import { useListError } from '@/hooks/list-error'
import { showActionError } from '@/hooks/show-action-error'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'
import { useTempStore } from '@/stores/temp'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { initLazyQuery, notificationsGQL } from '@/lib/api/query'
import { initMutation, deleteNotificationsGQL, replyNotificationGQL } from '@/lib/api/mutation'
import type { INotification } from '@/lib/interfaces'
import { getFileUrlByPath } from '@/lib/api/file'
import { useNotificationWarning } from '@/hooks/notification-warning'
import { playNotificationSound } from '@/lib/notification-sound'
import { showDesktopNotification } from '@/lib/desktop-notification'

export function useNotifications() {
  const store = useMainStore()
  const { notificationVolume } = storeToRefs(store)
  const { app, urlTokenKey } = storeToRefs(useTempStore())
  const { hasWarning: hasNotificationWarning, warningMessage: notificationWarningMessage, warningAction: notificationWarningAction } = useNotificationWarning()

  const notifications = ref<INotification[]>([])
  const { listError, setListError } = useListError(notifications)

  const active = ref(true)
  const allowed = computed(() => active.value && !!app.value?.access?.includes('NOTIFICATIONS'))
  onActivated(() => { active.value = true })
  onDeactivated(() => { active.value = false })

  function withIcon(row: Omit<INotification, 'icon'>): INotification {
    return { ...row, icon: getFileUrlByPath(urlTokenKey.value, 'pkgicon://' + row.appId) }
  }

  // Keep pushes that arrive after the snapshot request started, including deletions.
  let pending: Map<string, INotification | null> | undefined
  const { loading, fetch } = initLazyQuery({
    document: notificationsGQL,
    handle(data: { notifications: Omit<INotification, 'icon'>[] }, error, context) {
      if (!allowed.value || !pending || context?.meta !== pending) return
      const changes = pending
      pending = undefined
      setListError(error)
      if (error || !data?.notifications) return
      const rows = new Map(data.notifications.map(row => [row.id, withIcon(row)]))
      for (const [id, row] of changes) {
        if (row) rows.set(id, row)
        else rows.delete(id)
      }
      notifications.value = [...rows.values()]
    },
  })

  function refresh() {
    if (!allowed.value) return
    pending = new Map()
    return fetch(undefined, { force: true, meta: pending })
  }

  const { mutate: deleteNotifications } = initMutation({ document: deleteNotificationsGQL }, showActionError)
  const { mutate: replyNotification, loading: replySending } = initMutation({ document: replyNotificationGQL }, showActionError)

  // Reply state
  const replyingId = ref<string | null>(null)
  const replyingActionIndex = ref<number>(0)

  function startReply(id: string, actionIndex: number) { replyingId.value = id; replyingActionIndex.value = actionIndex }
  function cancelReply() { replyingId.value = null }
  async function sendReply(id: string, text: string) {
    if (!allowed.value || !text || replySending.value) return
    const result = await replyNotification({ id, actionIndex: replyingActionIndex.value, text })
    if (result?.data?.replyNotification === true && replyingId.value === id) cancelReply()
  }

  function remove(ids: Set<string>) {
    for (const id of ids) pending?.set(id, null)
    notifications.value = notifications.value.filter(row => !ids.has(row.id))
  }

  async function dismiss(items: INotification[]) {
    if (!allowed.value || !items.length) return
    const ids = items.map(row => row.id)
    const result = await deleteNotifications({ ids })
    const count = result?.data?.deleteNotifications?.affectedCount
    if (count === ids.length) {
      // Do not clear new arrivals or replacements while the request was in flight.
      remove(new Set(items.filter(row => notifications.value.includes(row)).map(row => row.id)))
    } else if (count > 0) {
      // A partial receipt contains a count, not the IDs that were dismissed.
      await refresh()
    }
  }
  const deleteItem = (item: INotification) => dismiss([item])
  const clearAll = () => dismiss(notifications.value)

  // Desktop notification + sound helper
  function notify(data: INotification) {
    if (notificationVolume.value > 0) playNotificationSound(notificationVolume.value)
    showDesktopNotification({ title: data.title, body: data.body, icon: data.icon, silent: true })
  }

  // MainView refreshes app.access on accessUpdated. Only attach to authorized data.
  watch([allowed, getGraphqlContextKey], ([enabled], _, onCleanup) => {
    if (!enabled) return
    const stop = [
      graphqlSubscriptions.subscribe('notificationCreated', data => {
        const row = withIcon(data)
        const existed = notifications.value.some(item => item.id === row.id)
        pending?.set(row.id, row)
        notifications.value = [row, ...notifications.value.filter(item => item.id !== row.id)]
        if (!existed) notify(row)
      }),
      graphqlSubscriptions.subscribe('notificationUpdated', data => {
        const row = withIcon(data)
        pending?.set(row.id, row)
        notifications.value = notifications.value.map(item => item.id === row.id ? row : item)
        notify(row)
      }),
      graphqlSubscriptions.subscribe('notificationDeleted', data => remove(new Set([data.id]))),
      graphqlSubscriptions.subscribe('notificationRefreshed', refresh, undefined, refresh),
    ]
    onCleanup(() => {
      stop.forEach(unsubscribe => unsubscribe())
      pending = undefined
      notifications.value = []
      setListError('')
      cancelReply()
    })
    void refresh()
  }, { immediate: true, flush: 'sync' })

  return {
    store, app, notificationVolume, notifications, listError, loading,
    hasNotificationWarning, notificationWarningMessage, notificationWarningAction,
    replyingId, replySending,
    startReply, cancelReply, sendReply, deleteItem, clearAll,
  }
}
