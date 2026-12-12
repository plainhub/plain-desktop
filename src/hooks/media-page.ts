import { useCompactLayout } from '@/hooks/panel-layout'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { computed, onActivated, onDeactivated, reactive, ref, watch, type Ref } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import { mediaRemovalActions, type IBucket, type IFilter, type IMedia, type IItemTagsUpdatedEvent, type IItemsTagsUpdatedEvent, type IMediaItemsActionedEvent } from '@/lib/interfaces'
import type { IUploadItem } from '@/stores/temp'
import { decodeBase64 } from '@/lib/strutil'
import { noDataKey } from '@/lib/list'
import { useSearch } from '@/hooks/search'
import { useSelectable, useDelete, selectAllQuery } from '@/hooks/list'
import { useBuckets, useBucketsTags, useDeleteMedia, useDeleteMediaItem } from '@/hooks/media'
import { useMediaFacets } from '@/hooks/media-facets'
import { useListError } from '@/hooks/list-error'
import { mediaGroups } from '@/lib/tag'
import { useDownload, useDownloadItems } from '@/hooks/files'
import { useMediaPageUpload } from '@/hooks/media-page-upload'
import { useMediaRestore, useMediaTrash } from '@/hooks/media-trash'
import { useKeyEvents } from '@/hooks/key-events'
import { replacePath } from '@/plugins/router'
import emitter from '@/plugins/eventbus'
import { DataType } from '@/lib/data'
import { directoryWithinRoot, getDirFromPath } from '@/lib/file-path'
import { generateDownloadFileName } from '@/lib/format'
import { mediaFileName } from '@/lib/media/file-name'
import { isSystemPhotoPath } from '@/lib/media/trash-path'
import { subscribeMediaLibraryUpdates, type MediaDataType } from '@/lib/media/library-updates'
import { createRefreshScheduler } from '@/lib/refresh-scheduler'
import { deleteMediaItemsGQL } from '@/lib/api/mutation'
import type { QueryFetchOptions } from '@/lib/api/query'

export interface MediaPageOptions {
  dataType: Extract<DataType, MediaDataType>
  routePath: string
  items: Ref<any[]>
  sortByRef: Ref<string>
  fileFilter: (name: string) => boolean
  downloadName: string
  uploadModalId: string
  uploadStorageKey: string
  doFetch: (options?: QueryFetchOptions) => void
  getScrollMode: () => boolean
  setupScroll?: () => void
  teardownScroll?: () => void
  onSort?: () => void
}

export function useMediaPage(options: MediaPageOptions) {
  const { dataType, routePath, items, sortByRef, fileFilter, doFetch } = options
  const compact = useCompactLayout()
  const mainStore = useMainStore()
  const tempStore = useTempStore()
  const { app, urlTokenKey } = storeToRefs(tempStore)
  const { parseQ } = useSearch()
  const route = useRoute()

  const filter = reactive<IFilter>({ tagIds: [], bucketId: undefined })
  const sorting = ref(false)
  const page = ref(1)
  const q = ref('')
  const limit = computed(() => mainStore.pageSize)
  const isActive = ref(false)

  const countKey = mediaGroups[dataType]
  const shared = useMediaFacets()?.[countKey]
  const facets = shared ?? useBucketsTags(dataType)
  const { tags, buckets } = facets
  const fetchBucketsTags = 'fetch' in facets ? facets.fetch : undefined
  const bucketsMap = computed(() => {
    const map: Record<string, IBucket> = {}
    buckets.value.forEach((it) => { map[it.id] = it })
    return map
  })
  const { view: viewBucket } = useBuckets(dataType)
  const sel = useSelectable(items)
  const { listError, setListError } = useListError(items, sel.total)
  const sidebarCount = computed(() => {
    if (!shared) return undefined
    if (!q.value) return tempStore.counter[countKey]
    return q.value === 'trash:true' ? tempStore.counter[`${countKey}Trash`] : undefined
  })
  function setListCount(count = sidebarCount.value) {
    if (count !== undefined && count >= 0) sel.total.value = count
  }
  watch(sidebarCount, (count) => { if (!listError.value) setListCount(count) })
  const { remove: removeMedia } = useDeleteMedia()
  const deleteItem = useDeleteMediaItem()
  const { deleteItems, confirmingDelete, deleteCount, deleteLoading, doDeleteItems, cancelDeleteItems } = useDelete(
    deleteMediaItemsGQL, sel, q, (query) => {
      emitter.emit('media_items_actioned', { type: dataType, action: 'DELETE', query })
    }, dataType, query => removeMedia(dataType, query),
  )
  const { downloadItems: downloadItemsZip } = useDownloadItems(
    urlTokenKey,
    dataType,
    sel.clearSelection,
    () => generateDownloadFileName(options.downloadName)
  )
  const { downloadFile } = useDownload(urlTokenKey)

  function downloadMediaFile(item: Pick<IMedia, 'id' | 'path' | 'title'>) {
    if (isSystemPhotoPath(item.path)) {
      return downloadFile(item.path, mediaFileName(item), item.id)
    }
    return downloadFile(item.path)
  }

  function downloadItems(realAllChecked: boolean, ids: string[], query: string) {
    if (!realAllChecked && ids.length === 1) {
      const item = items.value.find((it: any) => it.id === ids[0])
      if (item) {
        void downloadMediaFile(item)
        sel.clearSelection()
        return
      }
    }
    void downloadItemsZip(realAllChecked, ids, query)
  }

  async function downloadItemsEach(ids: string[]) {
    const selected = items.value.filter((it: any) => ids.includes(it.id))
    for (const item of selected) {
      void downloadMediaFile(item)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    sel.clearSelection()
  }

  const { trashLoading, trash } = useMediaTrash()
  const { restoreLoading, restore } = useMediaRestore()

  const upload = useMediaPageUpload({
    dataType,
    filter,
    buckets,
    fileFilter,
    uploadModalId: options.uploadModalId,
    uploadStorageKey: options.uploadStorageKey,
  })

  const gotoPage = (p: number) => {
    const qStr = route.query.q
    replacePath(mainStore, qStr ? `/${routePath}?page=${p}&q=${qStr}` : `/${routePath}?page=${p}`)
  }
  function onChangePageSize(size: number) {
    mainStore.pageSize = size
    const qStr = route.query.q
    replacePath(mainStore, qStr ? `/${routePath}?page=1&q=${qStr}` : `/${routePath}?page=1`)
  }

  const getQuery = () => sel.realAllChecked.value
    ? selectAllQuery(q.value)
    : `ids:${sel.selectedIds.value.join(',')}`
  const trashInEditMode = () => {
    if (filter.trash) {
      deleteItems()
    } else {
      trash(dataType, getQuery())
    }
  }
  const { keyDown: pageKeyDown, keyUp: pageKeyUp } = useKeyEvents(
    sel.total, limit, page,
    () => sel.selectAll(),
    () => sel.clearSelection(),
    gotoPage, trashInEditMode,
  )

  function handleMouseOverMode(e: MouseEvent, index: number) {
    sel.handleMouseOver(e, index)
  }
  function sort(value: string) {
    if (sortByRef.value === value) return
    sorting.value = true
    page.value = 1
    items.value = []
    options.onSort?.()
    sortByRef.value = value
    refreshItems()
  }

  const itemsTagsUpdatedHandler = (e: IItemsTagsUpdatedEvent) => { if (e.type === dataType) refreshItems() }
  const itemTagsUpdatedHandler = (e: IItemTagsUpdatedEvent) => { if (e.type === dataType) refreshItems() }
  function getActionedItemIds(e: IMediaItemsActionedEvent): Set<string> | null {
    if (e.id) return new Set([e.id])
    if (e.query?.startsWith('ids:')) {
      const ids = e.query.slice(4).split(',').filter(Boolean)
      return ids.length > 0 ? new Set(ids) : null
    }
    return null
  }

  function invalidateQuerySelection() {
    if (!sel.realAllChecked.value) return
    sel.realAllChecked.value = false
  }

  function refreshItems() {
    invalidateQuerySelection()
    doFetch({ force: true, latest: true })
  }

  const mediaItemsActionedHandler = (e: IMediaItemsActionedEvent) => {
    if (e.type !== dataType) return
    if (e.action === 'upload') {
      refreshItems()
      return
    }
    if (mediaRemovalActions.has(e.action)) {
      const idsToRemove = getActionedItemIds(e)
      if (idsToRemove) {
        invalidateQuerySelection()
        const remaining = items.value.filter((it) => !idsToRemove.has(it.id))
        const removed = items.value.length - remaining.length
        if (removed) {
          items.value = remaining
          sel.total.value = Math.max(0, sel.total.value - removed)
        }
        return
      }
    }
    sel.clearSelection()
    refreshItems()
  }
  let stopLibraryUpdates: (() => void) | undefined
  const libraryUpdated = () => {
    fetchBucketsTags?.(undefined, { force: true, latest: true })
    refreshItems()
  }
  const refetchTagsHandler = (type: string) => { if (type === dataType) fetchBucketsTags?.() }
  const uploadRefresh = createRefreshScheduler(() => {
    emitter.emit('media_items_actioned', { type: dataType, action: 'upload', query: '' })
  })
  const uploadTaskDoneHandler = (r: IUploadItem) => {
    if (r.status !== 'done' || !fileFilter(r.fileName)) return
    const shouldRefresh = !filter.bucketId || buckets.value.some((b) =>
      b.id === filter.bucketId && b.coverItems.some(({ path }) => directoryWithinRoot(r.dir, getDirFromPath(path)))
    )
    if (shouldRefresh) uploadRefresh.schedule()
  }

  function applyRouteQuery() {
    const nextPage = parseInt(route.query.page?.toString() ?? '1')
    const nextQuery = decodeBase64(route.query.q?.toString() ?? '')
    const requestedPage = Number.isFinite(nextPage) && nextPage > 0 ? nextPage : 1
    if (requestedPage !== page.value || nextQuery !== q.value) {
      sel.clearSelection()
    }
    page.value = requestedPage
    q.value = nextQuery
    parseQ(filter, q.value)
    refreshItems()
  }
  watch([() => route.path, () => route.query.page, () => route.query.q], ([path]) => {
    if (isActive.value && path === `/${routePath}`) applyRouteQuery()
  })
  let stopPermissionsUpdated: (() => void) | undefined

  onActivated(() => {
    fetchBucketsTags?.()
    isActive.value = true
    applyRouteQuery()
    stopLibraryUpdates?.()
    stopLibraryUpdates = subscribeMediaLibraryUpdates(dataType, libraryUpdated)
    emitter.on('item_tags_updated', itemTagsUpdatedHandler)
    emitter.on('items_tags_updated', itemsTagsUpdatedHandler)
    emitter.on('media_items_actioned', mediaItemsActionedHandler)
    emitter.on('upload_task_done', uploadTaskDoneHandler)
    if (fetchBucketsTags) emitter.on('refetch_tags', refetchTagsHandler)
    stopPermissionsUpdated = graphqlSubscriptions.subscribe('accessUpdated', libraryUpdated)
    window.addEventListener('keydown', pageKeyDown)
    window.addEventListener('keyup', pageKeyUp)
    if (options.getScrollMode()) options.setupScroll?.()
  })
  onDeactivated(() => {
    isActive.value = false
    uploadRefresh.dispose()
    stopLibraryUpdates?.()
    stopLibraryUpdates = undefined
    emitter.off('item_tags_updated', itemTagsUpdatedHandler)
    emitter.off('items_tags_updated', itemsTagsUpdatedHandler)
    emitter.off('media_items_actioned', mediaItemsActionedHandler)
    emitter.off('upload_task_done', uploadTaskDoneHandler)
    if (fetchBucketsTags) emitter.off('refetch_tags', refetchTagsHandler)
    stopPermissionsUpdated?.()
    window.removeEventListener('keydown', pageKeyDown)
    window.removeEventListener('keyup', pageKeyUp)
    options.teardownScroll?.()
  })

  return {
    compact, mainStore, tempStore, app, urlTokenKey, noDataKey,
    filter, page, q, sorting, limit, dataType,
    ...upload,
    tags, buckets, bucketsMap, deleteItems, deleteItem, confirmingDelete, deleteCount, deleteLoading, doDeleteItems, cancelDeleteItems, viewBucket,
    sidebarCount, setListCount, listError, setListError,
    ...sel, downloadItems, downloadItemsEach, downloadFile, downloadMediaFile,
    trashLoading, trash, restoreLoading, restore,
    gotoPage, onChangePageSize, getQuery, sort, handleMouseOverMode, refreshItems,
  }
}
