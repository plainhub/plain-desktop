import { ref, watch, type Ref } from 'vue'
import { usePageScope } from '@/hooks/page-scope'

export function useMediaScroll(loadMore: () => void, rows?: Ref<unknown[]>) {
  const sentinel = ref<HTMLElement | null>(null)
  usePageScope(scope => {
    const stop = watch([sentinel, () => rows?.value], ([element], _, cleanup) => {
      if (!element) return
      const observer = new IntersectionObserver(([entry]) => {
        if (scope.active && entry?.isIntersecting) loadMore()
      }, { rootMargin: '200px' })
      observer.observe(element)
      cleanup(() => observer.disconnect())
    }, { flush: 'post', immediate: true })
    scope.onDispose(stop)
  })
  return sentinel
}
