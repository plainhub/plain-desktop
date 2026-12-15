import { computed, reactive, ref, watch } from 'vue'
import { usePageScope } from '@/hooks/page-scope'
import { stringifyQuery, useRoute } from 'vue-router'
import { useSearch } from '@/hooks/search'
import type { DataType } from '@/lib/data'
import type { IFilter } from '@/lib/interfaces'
import { decodeBase64 } from '@/lib/strutil'
import { mediaGroups } from '@/lib/tag'
import { replacePath } from '@/plugins/router'
import { useMainStore } from '@/stores/main'

export type MediaType = Extract<DataType, keyof typeof mediaGroups>
export type MediaRoute = ReturnType<typeof useMediaRoute>

export function useMediaRoute<T extends MediaType>(dataType: T, collectionQuery?: string) {
  const path = '/' + mediaGroups[dataType]
  const route = useRoute()
  const mainStore = useMainStore()
  const { parseQ } = useSearch()
  const filter = reactive<IFilter>({ tagIds: [] })
  const page = ref(1)
  const q = ref('')
  const limit = computed(() => mainStore.pageSize)

  function gotoPage(p: number) {
    if (collectionQuery) {
      const params = stringifyQuery({ ...route.query, page: p })
      replacePath(mainStore, path + '?' + params)
      return
    }
    const query = route.query.q
    replacePath(mainStore, `${path}?page=${p}${query ? '&q=' + query : ''}`)
  }

  function onChangePageSize(size: number) {
    mainStore.pageSize = size
    gotoPage(1)
  }

  function onQueryChange(load: (changed: boolean) => void) {
    usePageScope(scope => {
      const stop = watch([() => route.path, () => route.query.page, () => route.query.q], ([current, p, query]) => {
        if (current !== path) return
        const n = parseInt(p?.toString() ?? '1')
        const nextPage = Number.isFinite(n) && n > 0 ? n : 1
        const nextQuery = collectionQuery ?? decodeBase64(query?.toString() ?? '')
        const changed = nextPage !== page.value || nextQuery !== q.value
        page.value = nextPage
        q.value = nextQuery
        parseQ(filter, nextQuery)
        load(changed)
      }, { immediate: true })
      scope.onDispose(stop)
    })
  }

  return { dataType, filter, page, q, limit, gotoPage, onChangePageSize, onQueryChange }
}
