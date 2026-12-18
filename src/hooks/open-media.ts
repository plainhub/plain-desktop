import { type Ref } from 'vue'
import type { ISource } from '@/components/lightbox/types'
import { useLightboxSources, type PreviewSources } from '@/hooks/lightbox-route'
import { useTempStore } from '@/stores/temp'

// Open the shared in-page preview from a supplied list or the caller’s current list.
export function useOpenMedia(sources?: Ref<ISource[]>, options?: Omit<PreviewSources, 'sources'>) {
  const tempStore = useTempStore()
  if (sources) useLightboxSources({ ...options, sources })

  function open(index: number, override?: ISource[], readOnly = options?.readOnly ?? false): void {
    const list = override ?? sources?.value
    if (!list) return
    const source = list[index]
    if (!source) return
    tempStore.lightbox = { sources: list, index, visible: true, readOnly, onLoadMore: options?.loadMore }
  }

  return { open }
}
