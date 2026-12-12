import router, { replacePath } from '@/plugins/router'
import { useMainStore } from '@/stores/main'
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useSearch } from '@/hooks/search'
import { decodeBase64, encodeBase64 } from '@/lib/strutil'
import type { IDocExtGroup, IFilter, IMediaItemsActionedEvent } from '@/lib/interfaces'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { DataType } from '@/lib/data'
import { mediaGroups } from '@/lib/tag'
import { initLazyQuery } from '@/lib/api/query'
import { buildQuery, parseQuery } from '@/lib/search'
import emitter from '@/plugins/eventbus'
import { subscribeMediaLibraryUpdates, type MediaDataType } from '@/lib/media/library-updates'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { getGraphqlContextKey } from '@/lib/api/gql-client'

export function useMediaSidebar(type: Extract<DataType, MediaDataType>, gql: string) {
  const mainStore = useMainStore()
  const { counter, app } = storeToRefs(useTempStore())
  const { parseQ } = useSearch()
  const filter = reactive<IFilter>({ tagIds: [] })
  const group = ref('')
  const trash = ref(false)
  const selectedTagId = ref('')
  const selectedBucketId = ref('')
  const selectedExt = ref('')

  const countKey = mediaGroups[type]
  const trashKey = `${countKey}Trash` as const
  const total = computed(() => counter.value[countKey])
  const totalTrash = computed(() => counter.value[trashKey])

  const extGroups = computed<IDocExtGroup[]>(() => {
    if (type !== DataType.DOC) return []
    return counter.value?.docExtGroups ?? []
  })

  const { fetch } = initLazyQuery({
    handle: (data: { total: number; trash: number; extGroups?: IDocExtGroup[] }) => {
      if (!data) return
      counter.value[countKey] = data.total
      counter.value[trashKey] = data.trash
      if (type === DataType.DOC) counter.value.docExtGroups = data.extGroups ?? []
    },
    document: gql,
    variables: () => ({ query: '' }),
  })

  function updateActive() {
    const route = router.currentRoute.value
    group.value = route.meta.group || ''
    const q = decodeBase64(route.query.q?.toString() ?? '')
    parseQ(filter, q)
    selectedTagId.value = filter.tagIds.length === 1 ? filter.tagIds[0] : ''
    trash.value = filter.trash ?? false
    selectedBucketId.value = filter.bucketId ?? ''
    if (type === DataType.DOC) {
      const fields = parseQuery(q)
      const extField = fields.find((f) => f.name === 'ext')
      selectedExt.value = extField?.value ?? ''
    }
    if (selectedTagId.value && selectedBucketId.value) selectedTagId.value = ''
    if (trash.value) { selectedBucketId.value = ''; selectedTagId.value = ''; selectedExt.value = '' }
  }

  let active = false
  watch(() => router.currentRoute.value.fullPath, () => { if (active) updateActive() })

  function viewTrash() {
    replacePath(mainStore, `/${group.value}?q=${encodeBase64(buildQuery([{ name: 'trash', op: '', value: 'true' }]))}`)
  }

  function viewAll() { replacePath(mainStore, `/${group.value}`) }

  function viewByExt(ext: string) {
    replacePath(mainStore, `/${group.value}?q=${encodeBase64(buildQuery([{ name: 'ext', op: '', value: ext }]))}`)
  }

  const refresh = () => fetch(undefined, { force: true, latest: true })
  watch(getGraphqlContextKey, () => {
    if (!active) return
    counter.value[countKey] = -1
    counter.value[trashKey] = -1
    if (type === DataType.DOC) counter.value.docExtGroups = []
    void refresh()
  })
  const mediaItemsActionedHandler = (event: IMediaItemsActionedEvent) => { if (event.type === type) void refresh() }
  let stopUpdates: (() => void) | undefined
  function activate() {
    if (active) return
    active = true
    updateActive()
    void refresh()
    emitter.on('media_items_actioned', mediaItemsActionedHandler)
    const stopLibrary = subscribeMediaLibraryUpdates(type, refresh)
    const stopAccess = graphqlSubscriptions.subscribe('accessUpdated', refresh)
    let connected = true
    const stopConnection = graphqlSubscriptions.onConnectionChange(status => {
      if (status === null) return
      if (status && !connected) void refresh()
      connected = status
    })
    stopUpdates = () => {
      emitter.off('media_items_actioned', mediaItemsActionedHandler)
      stopLibrary()
      stopAccess()
      stopConnection()
    }
  }
  function deactivate() {
    active = false
    stopUpdates?.()
    stopUpdates = undefined
  }
  onMounted(activate)
  onActivated(activate)
  onDeactivated(deactivate)
  onUnmounted(deactivate)

  return { app, total, totalTrash, trash, selectedTagId, selectedBucketId, selectedExt, extGroups, viewAll, viewTrash, viewByExt }
}
