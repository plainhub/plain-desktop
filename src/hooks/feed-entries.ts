import { useListError } from '@/hooks/list-error'
import { feedEntriesGQL, initLazyQuery } from '@/lib/api/query'
import type { IFeedEntry } from '@/lib/interfaces'
import { ref, type Ref } from 'vue'
import { useListQueryScope } from '@/hooks/list-loading'

export const useList = (items: Ref<IFeedEntry[]>, q: Ref<string>, total: Ref<number>) => {
  const { listError, setListError } = useListError(items, total)

  const page = ref(1)
  const limit = 100
  const noMore = ref(false)
  const { displayedQuery, switching, clearStaleItems, commitQuery } = useListQueryScope(q, items, total)
  const { loading, fetch: fetchList } = initLazyQuery({
    handle: (data: { items: IFeedEntry[]; total: number }, error: string, context) => {
      if (context?.variables?.query !== q.value) return
      if (error || !data) clearStaleItems()
      setListError(error)
      if (!error && data) {
        noMore.value = data.items.length < limit
        const newItems = data.items
        if (context.variables?.offset === 0) {
          items.value = newItems
        } else {
          items.value = items.value.concat(newItems)
        }
        total.value = data.total
      }
      commitQuery()
    },
    document: feedEntriesGQL,
    variables: () => ({
      offset: (page.value - 1) * limit,
      limit,
      query: q.value,
    }),
  })

  // The first list request starts when the sidebar is activated.
  loading.value = true

  return {
    listError, page,
    noMore,
    loading, displayedQuery, switching,
    fetch: () => fetchList(undefined, { latest: true }),
    loadMore: () => {
      if (switching.value || noMore.value || loading.value) {
        return
      }
      page.value++
    },
  }
}
