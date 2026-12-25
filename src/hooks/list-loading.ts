import { computed, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

export function useDelayedEmptyListSkeleton<T>(loading: MaybeRefOrGetter<boolean>, items: Ref<T[]>) {
  const showSkeleton = ref(false)
  watch(() => toValue(loading) && items.value.length === 0, (pending, _, onCleanup) => {
    showSkeleton.value = false
    if (pending) {
      const timer = setTimeout(() => { showSkeleton.value = true }, 100)
      onCleanup(() => clearTimeout(timer))
    }
  }, { immediate: true, flush: 'sync' })
  return showSkeleton
}

export function useListQueryScope<T>(query: MaybeRefOrGetter<string>, items: Ref<T[]>, total: Ref<number>, initialQuery = toValue(query)) {
  const displayedQuery = ref(initialQuery)
  const switching = computed(() => displayedQuery.value !== toValue(query))
  function clearStaleItems() {
    if (!switching.value) return
    items.value = []
    total.value = 0
  }
  function commitQuery() { displayedQuery.value = toValue(query) }
  return { displayedQuery, switching, clearStaleItems, commitQuery }
}
