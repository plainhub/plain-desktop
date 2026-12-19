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

  const { loading, fetch } = initLazyQuery({
    handle: (data: { clipboardItems: IClipboardItem[]; clipboardItemCount: number }, error: string) => {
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
    if (clipboardSync.value) fetch()
  }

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
    fetch()
  }

  const onChangePageSize = (size: number) => {
    mainStore.pageSize = size
    page.value = 1
    fetch()
  }

  const { mutate: deleteClipboardItems, loading: deleting } = initMutation({ document: deleteClipboardItemsGQL }, showActionError)

  const canClear = computed(() => clipboardSync.value && historyAvailable.value && total.value > 0)

  async function reloadFirstPage() {
    page.value = 1
    await fetch(undefined, { force: true, latest: true })
  }

  async function clearHistory() {
    if (!canClear.value || deleting.value) return
    const result = await deleteClipboardItems({ query: 'all:true' })
    if (result?.data?.deleteClipboardItems) await reloadFirstPage()
  }

  const deleteItem = (item: IClipboardItem) => {
    items.value = items.value.filter((it) => it.id !== item.id)
    total.value--
    deleteClipboardItems({ query: `ids:${item.id}` })
  }

  const clipText = ref('')
  const clipTextError = ref(false)

  const { mutate: mutateSetClipboard, loading: setClipLoading } = initMutation({ document: setClipboardGQL }, showActionError)

  function pasteClipboardText() {
    navigator.clipboard.readText().then((text) => { clipText.value = text })
  }

  async function sendToPhone() {
    if (setClipLoading.value) return
    const text = clipText.value
    if (!text) { clipTextError.value = true; return }
    const result = await mutateSetClipboard({ text })
    if (result?.data?.setClipboard !== true) return
    if (clipText.value === text) clipText.value = ''
    await reloadFirstPage()
  }

  watch(clipText, () => { clipTextError.value = false })

  return {
    app, items, listError, total, page, limit, loading, clipboardSync,
    load, open, gotoPage, onChangePageSize, deleteItem, clearHistory, canClear, deleting,
    clipText, clipTextError, setClipLoading, pasteClipboardText, sendToPhone,
  }
}
