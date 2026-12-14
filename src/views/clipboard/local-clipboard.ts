import { SubscriptionClient } from '@/lib/api/subscription-client'
import { clipboardHistoryChanged } from '@/lib/api/subscription-operations'
import { openNative } from '@/lib/api/subscription-connection'
import { computed, ref, watch } from 'vue'
import { useMainStore } from '@/stores/main'
import { getLoginPeerRevision } from '@/lib/device/login-peers'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { gqlFetchPeer } from '@/lib/api/peer-client'
import { clipboardItemsGQL } from '@/lib/api/query'
import { deleteClipboardItemsGQL } from '@/lib/api/mutation'
import { ClipboardErrorCode } from '@/lib/api/clipboard-error-code'
import { findClipboardPeer, onLocalClipboardHistoryChanged } from '@/lib/peer/local-clipboard-data'
import type { IClipboardItem } from '@/lib/interfaces'

export function useLocalClipboard(peerId: string) {
  const store = useMainStore()
  const limit = computed(() => store.pageSize)
  const page = ref(1)
  const items = ref<IClipboardItem[]>([])
  const total = ref(0)
  const status = ref<'loading' | 'ready' | 'disabled' | 'offline' | 'error'>('loading')
  let refresh: (() => Promise<void>) | undefined

  watch([() => store.quick === 'clipboard', () => peerId ? getLoginPeerRevision(peerId) : 0], ([open], _, onCleanup) => {
    refresh = undefined
    if (!open) return
    const peer = peerId ? findClipboardPeer(peerId) : undefined
    const request = peer ? <T>(doc: string, vars: Record<string, unknown>) => gqlFetchPeer<T>(peer, doc, vars)
      : bindGraphqlClient()
    let active = true
    let version = 0
    const load = async () => {
      const revision = ++version
      const result = await request<{ clipboardItems: IClipboardItem[]; clipboardItemCount: number }>(
        clipboardItemsGQL, { offset: (page.value - 1) * limit.value, limit: limit.value, query: '' },
      ).catch(() => undefined)
      if (!active || revision !== version || (peerId && !findClipboardPeer(peerId))) return
      if (!result || result.errors?.length) {
        const error = result?.errors?.[0]
        status.value = error?.extensions?.code === ClipboardErrorCode.ClipboardSyncDisabled ||
          error?.message === ClipboardErrorCode.ClipboardSyncDisabled ? 'disabled' : !result && peer ? 'offline' : 'error'
        items.value = []
        total.value = 0
        return
      }
      status.value = 'ready'
      items.value = result.data.clipboardItems
      total.value = result.data.clipboardItemCount
    }
    onCleanup(() => { active = false })
    items.value = []
    total.value = 0
    page.value = 1
    if (peerId && !peer) {
      status.value = 'offline'
      return
    }
    status.value = 'loading'
    refresh = load
    if (peer) {
      const stream = new SubscriptionClient(callbacks => openNative(callbacks, { kind: 'PEER', peerId }), () => true)
      stream.setOperations([clipboardHistoryChanged])
      stream.subscribe('clipboardHistoryChanged', load)
      stream.onAttached(load)
      stream.onConnectionChange(connected => { if (connected === false && active) {
        version++
        items.value = []
        total.value = 0
        status.value = 'offline'
      } })
      onCleanup(() => stream.stop())
      stream.start()
    } else {
      onCleanup(onLocalClipboardHistoryChanged(load))
      void load()
    }
  }, { immediate: true })

  function gotoPage(value: number) {
    page.value = value
    void refresh?.()
  }

  async function deleteHistory(query: string) {
    const peer = peerId ? findClipboardPeer(peerId) : undefined
    if (peerId && !peer) throw new Error('Clipboard device is no longer available')
    const vars = { query }
    const result = peer ? await gqlFetchPeer(peer, deleteClipboardItemsGQL, vars)
      : await bindGraphqlClient()(deleteClipboardItemsGQL, vars)
    if (result.errors?.length || !result.data?.deleteClipboardItems) throw new Error('Clipboard history could not be deleted')
  }

  async function deleteItem(item: IClipboardItem) {
    await deleteHistory(`ids:${item.id}`)
    if (refresh) {
      if (page.value > 1 && items.value.length === 1) page.value--
      await refresh()
    }
  }

  async function clearHistory() {
    await deleteHistory('all:true')
    page.value = 1
    await refresh?.()
  }

  return { items, total, status, page, limit, gotoPage, deleteItem, clearHistory }
}
