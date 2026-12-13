import { computed, inject, provide, type InjectionKey, type Ref, type ShallowUnwrapRef } from 'vue'
import type { useSelectable } from '@/hooks/list'
import type { useMediaSelectionActions } from '@/hooks/media-selection'
import type { useMediaDownload } from '@/hooks/media-download'
import type { useDeleteMediaItem } from '@/hooks/media'
import type { DataType } from '@/lib/data'
import type { IBucket, IFilter, IImageItem, ITag, IVideoItem } from '@/lib/interfaces'

export type MediaItem = IImageItem | IVideoItem

type Selection = Pick<ShallowUnwrapRef<ReturnType<typeof useSelectable>>,
  'selectedIdSet' | 'shiftEffectingIdSet' | 'shouldSelect' | 'handleItemClick' | 'handleMouseOver' | 'toggleSelect'>

const mediaSelectionKey: InjectionKey<{
  selection: Selection
  view: (index: number) => void
  shiftPreview: (id: string) => boolean | null
}> = Symbol()

export const mediaCatalogKey: InjectionKey<{
  dataType: DataType.IMAGE | DataType.VIDEO
  bucketsMap: Ref<Record<string, IBucket>>
  tags: Ref<ITag[]>
  viewBucket: (id: string) => void
}> = Symbol()

export const mediaActionsKey: InjectionKey<{
  filter: Pick<IFilter, 'trash'>
  actions: Pick<ReturnType<typeof useMediaSelectionActions>, 'trash' | 'restore' | 'trashLoading' | 'restoreLoading'>
  deleteItem: ReturnType<typeof useDeleteMediaItem>
  downloadMediaFile: ReturnType<typeof useMediaDownload>['downloadMediaFile']
}> = Symbol()

export function provideMediaSelection(selection: Selection, view: (index: number) => void) {
  const shiftPreview = (id: string) => selection.shiftEffectingIdSet.has(id) ? selection.shouldSelect : null
  provide(mediaSelectionKey, { selection, view, shiftPreview })
  return shiftPreview
}

export function useMediaItemSelection(props: { item: MediaItem; index: number }) {
  const { selection, view, shiftPreview } = inject(mediaSelectionKey)!
  const selected = computed(() => selection.selectedIdSet.has(props.item.id))
  const preview = computed(() => shiftPreview(props.item.id))
  return {
    selected,
    selecting: computed(() => preview.value !== null),
    checked: computed(() => preview.value ?? selected.value),
    click: (event: MouseEvent) => selection.handleItemClick(event, props.item, props.index, view),
    mouseEnter: (event: MouseEvent) => selection.handleMouseOver(event, props.index),
    toggle: (event: MouseEvent) => selection.toggleSelect(event, props.item, props.index),
  }
}
