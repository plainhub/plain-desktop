import { useListError } from '@/hooks/list-error'
import { showActionError } from '@/hooks/show-action-error'
import { ClipboardErrorCode } from '@/lib/api/clipboard-error-code'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import emitter from '@/plugins/eventbus'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import { initLazyQuery, clipboardItemsGQL } from '@/lib/api/query'
import { initMutation, deleteClipboardItemsGQL, setClipboardGQL } from '@/lib/api/mutation'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import type { IClipboardItem } from '@/lib/interfaces'

export function useClipboardData() {
  const mainStore = useMainStore()
  const { app } = storeToRefs(useTempStore())

  const page = ref(1)
  const limit = computed(() => mainStore.pageSize)
  const items = ref<IClipboardItem[]>([])
  const total = ref(0)
  const historyAvailable = ref(false)
  const { listError, setListError } = useListError(items, total)
  /** Phone-side master switch — the CLIPBOARD API permission served by the resident app query. */
  const clipboardSync = computed(() => app.value?.access?.includes('CLIPBOARD') ?? false)

  const { loading, fetch, result: history } = initLazyQuery({
    handle: (data: { clipboardItems: IClipboardItem[]; clipboardItemCount: number }, error: string) => {
      if (!clipboardSync.value) {
        history.value = undefined
        return
      }
      historyAvailable.value = !error && !!data
      if (error === ClipboardErrorCode.ClipboardSyncDisabled) {
        items.value = []
        total.value = 0
        setListError('clipboard_disabled_on_device')
        return
      }
      setListError(error)
      if (!error && data) {
        items.value = data.clipboardItems
        total.value = data.clipboardItemCount
      }
    },
    document: clipboardItemsGQL,
    variables: () => ({
      offset: (page.value - 1) * limit.value,
      limit: limit.value,
      query: '',
    }),
  })

  function load() {
    if (clipboardSync.value) void fetch()
  }

  watch(clipboardSync, (enabled) => {
    if (enabled) {
      // A fresh snapshot invalidates requests from before access was revoked.
      void reloadFirstPage()
      return
    }
    history.value = undefined
    historyAvailable.value = false
    items.value = []
    total.value = 0
    page.value = 1
    setListError('clipboard_disabled_on_device')
  }, { flush: 'sync' })

  /** Panel opened: reload when enabled; otherwise refresh the app query so a
   *  phone-side toggle is picked up. */
  function open() {
    if (clipboardSync.value) {
      fetch()
    } else {
      emitter.emit('refetch_app')
    }
  }

  load()

  /** Phone copied, sent or deleted clipboard text: reload the visible history. */
  const stopHistory = graphqlSubscriptions.subscribe('clipboardHistoryChanged', () => {
    if (clipboardSync.value) void fetch(undefined, { force: true, latest: true })
  })
  onScopeDispose(stopHistory)

  const gotoPage = (p: number) => {
    page.value = p
    load()
  }

  const onChangePageSize = (size: number) => {
    mainStore.pageSize = size
    page.value = 1
    load()
  }

  const { mutate: deleteClipboardItems, loading: submittingDelete } = initMutation({ document: deleteClipboardItemsGQL }, showActionError)
  const refreshingDelete = ref(false)
  const deleting = computed(() => submittingDelete.value || refreshingDelete.value)

  const canClear = computed(() => clipboardSync.value && historyAvailable.value && total.value > 0)

  async function reloadFirstPage() {
    if (!clipboardSync.value) return
    page.value = 1
    await fetch(undefined, { force: true, latest: true })
  }

  async function clearHistory() {
    if (!canClear.value || deleting.value) return
    const result = await deleteClipboardItems({ query: 'all:true' })
    if (result?.data?.deleteClipboardItems) await reloadFirstPage()
  }

  async function deleteItem(item: IClipboardItem) {
    if (!clipboardSync.value || deleting.value) return
    refreshingDelete.value = true
    try {
      const result = await deleteClipboardItems({ query: `ids:${item.id}` })
      if (!result?.data?.deleteClipboardItems || !clipboardSync.value) return
      await fetch(undefined, { force: true, latest: true })
      if (clipboardSync.value && historyAvailable.value && !items.value.length && page.value > 1) {
        page.value = Math.max(1, Math.ceil(total.value / limit.value))
        await fetch(undefined, { force: true, latest: true })
      }
    } finally {
      refreshingDelete.value = false
    }
  }

  const clipText = ref('')
  const clipTextError = ref(false)

  const { mutate: mutateSetClipboard, loading: setClipLoading } = initMutation({ document: setClipboardGQL }, showActionError)

  async function sendToPhone() {
    if (setClipLoading.value) return
    const text = clipText.value
    if (!text.trim()) { clipTextError.value = true; return }
    const result = await mutateSetClipboard({ text })
    if (result?.data?.setClipboard !== true) return
    if (clipText.value === text) clipText.value = ''
    await reloadFirstPage()
  }

  watch(clipText, () => { clipTextError.value = false })

  return {
    app, items, listError, total, page, limit, loading, clipboardSync,
    load, open, gotoPage, onChangePageSize, deleteItem, clearHistory, canClear, deleting,
    clipText, clipTextError, setClipLoading, sendToPhone,
  }
}
