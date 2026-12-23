import { computed, ref, shallowRef, useTemplateRef, watch, type Ref } from 'vue'
import { useTempStore, type IUploadItem } from '@/stores/temp'
import { usePageScope } from '@/hooks/page-scope'
import { directoryPathKey, joinPath } from '@/lib/file-path'

export function usePageUploads(items: Ref<{ path: string }[]>, enabled: () => boolean) {
  const scroller = useTemplateRef<HTMLElement | { scrollToOffset(offset: number): void }>('uploadScroller')
  const store = useTempStore()
  const pending = shallowRef<IUploadItem[]>([])
  const visible = ref(false)

  usePageScope(scope => {
    visible.value = true
    pending.value = pending.value.filter(item => item.status !== 'CANCELED' && item.status !== 'done')
    scope.onDispose(() => { visible.value = false })
    scope.onDispose(watch(() => store.uploads, (uploads, previous) => {
      if (uploads.length > previous.length) {
        if (!enabled()) return
        const target = scroller.value
        if (target && 'scrollToOffset' in target) target.scrollToOffset(0)
        else if (target) target.scrollTop = 0
        pending.value = [...uploads.slice(previous.length), ...pending.value]
      } else {
        const retained = new Set(uploads)
        pending.value = pending.value.filter(item => retained.has(item))
      }
    }, { flush: 'sync' }))
    scope.onDispose(watch(items, (items, previous) => {
      if (!pending.value.length) return
      const paths = new Set(items.map(item => directoryPathKey(item.path)))
      for (const item of previous) paths.delete(directoryPathKey(item.path))
      pending.value = pending.value.filter(item => item.status !== 'done' &&
        !(item.status === 'saving' && paths.has(directoryPathKey(joinPath(item.dir, item.file.name)))))
    }))
  })
  return computed(() => visible.value && enabled() ? pending.value : [])
}
