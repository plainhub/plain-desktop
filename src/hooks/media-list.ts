import { computed, ref, watch, type Ref } from 'vue'
import { usePageScope } from '@/hooks/page-scope'
import { useSelectable } from '@/hooks/list'
import { useListError } from '@/hooks/list-error'
import { useBuckets, useBucketsTags } from '@/hooks/media'
import { useMediaFacets } from '@/hooks/media-facets'
import type { MediaRoute } from '@/hooks/media-route'
import { useMediaScroll } from '@/hooks/media-scroll'
import { getFileId } from '@/lib/api/file'
import { initLazyQuery } from '@/lib/api/query'
import { DataType } from '@/lib/data'
import type { IBucket, IData, IMedia } from '@/lib/interfaces'
import { mediaListPage } from '@/lib/media/list-page'
import { mediaGroups } from '@/lib/tag'
import { useTempStore } from '@/stores/temp'

export function withMediaFileIds<T extends IMedia>(rows: T[], key: Uint8Array | null) {
  return rows.map(item => ({ ...item, fileId: getFileId(key, item.path, item.id) }))
}

export function useMediaCatalog({ dataType, q }: Pick<MediaRoute, 'dataType' | 'q'>) {
  const tempStore = useTempStore()
  const name = mediaGroups[dataType]
  const shared = useMediaFacets()?.[name]
  const facets = shared ?? useBucketsTags(dataType)
  const { tags, buckets } = facets
  const fetchBucketsTags = 'fetch' in facets ? facets.fetch : undefined
  const bucketsMap = computed(() => {
    const map: Record<string, IBucket> = {}
    for (const bucket of buckets.value) map[bucket.id] = bucket
    return map
  })
  const { view: viewBucket } = useBuckets(dataType)
  const sidebarCount = computed(() => {
    if (!shared) return undefined
    if (!q.value) return tempStore.counter[name]
    return q.value === 'trash:true' ? tempStore.counter[`${name}Trash`] : undefined
  })
  return { tags, buckets, bucketsMap, viewBucket, fetchBucketsTags, sidebarCount }
}

interface MediaQuery<Result, Item> {
  document: string
  read: (data: Result) => { items: Item[]; total?: number }
}

export interface MediaSettings {
  sortBy: Ref<string>
  scrollPaging: Ref<boolean>
  groupBy?: Ref<string>
}

export function useMediaList<Result, Item extends IData>(route: MediaRoute, source: MediaQuery<Result, Item>, settings: MediaSettings) {
  const { page, limit, q, filter, dataType } = route
  const { sortBy, groupBy, scrollPaging } = settings
  const catalog = useMediaCatalog(route)
  const { sidebarCount } = catalog
  const items = ref<Item[]>([]) as Ref<Item[]>
  const selection = useSelectable(items)
  const { total, realAllChecked, clearSelection } = selection
  const { listError, setListError } = useListError(items, total)
  const loaded = ref(false)
  const grouped = computed(() => groupBy?.value === 'TAKEN_AT')
  const showGroups = computed(() => grouped.value && !filter.text)
  const scrollMode = computed(() => grouped.value || scrollPaging.value)
  const visual = dataType === DataType.IMAGE || dataType === DataType.VIDEO
  const noMore = ref(false)

  function setCount(count = sidebarCount.value) {
    if (count !== undefined && count >= 0) total.value = count
  }
  watch(sidebarCount, count => { if (!listError.value) setCount(count) })

  const variables = (refresh = false) => ({
    ...mediaListPage(page.value, limit.value, refresh && scrollMode.value),
    query: q.value,
    skipCount: sidebarCount.value !== undefined,
    sortBy: showGroups.value ? 'TAKEN_AT_DESC' : sortBy.value,
  })
  const { loading, fetch } = initLazyQuery<Result>({
    document: source.document,
    variables,
    handle(data, error, context) {
      loaded.value = true
      setListError(error)
      if (error || !data) return
      const result = source.read(data)
      let rows = result.items
      if (scrollMode.value && Number(context?.variables?.offset ?? 0) > 0) {
        if (visual) {
          const ids = new Set(items.value.map(item => item.id))
          rows = rows.filter(item => !ids.has(item.id))
        }
        items.value = items.value.concat(rows)
      } else {
        items.value = rows
      }
      setCount(result.total)
      noMore.value = result.items.length < Number(context?.variables?.limit ?? limit.value)
    },
  })

  // Load the next page of the current window. Returns false when the list is
  // complete (or cannot grow), true while another page may still arrive.
  function loadMore(): boolean {
    if (noMore.value || !scrollMode.value) return false
    if (loading.value) return true
    page.value++
    void fetch()
    return true
  }

  const sentinel = useMediaScroll(loadMore, visual ? items : undefined)

  function refresh() {
    realAllChecked.value = false
    void fetch(variables(true), { force: true, latest: true })
  }
  route.onQueryChange(changed => {
    if (changed) clearSelection()
    refresh()
  })

  function reset() {
    page.value = 1
    items.value = []
    noMore.value = false
  }
  usePageScope(scope => {
    const stop = watch(groupBy ? [groupBy, scrollPaging] : scrollPaging, () => {
      reset()
      void fetch()
    })
    scope.onDispose(stop)
  })
  function sort(value: string) {
    if (sortBy.value === value) return
    page.value = 1
    noMore.value = false
    sortBy.value = value
    refresh()
  }

  return { items, selection, catalog, listError, loaded, loading, showGroups, scrollMode, sentinel, refresh, sort, loadMore }
}
