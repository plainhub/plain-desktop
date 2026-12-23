import { computed, inject, type InjectionKey, type Ref, type ShallowUnwrapRef } from 'vue'
import { mediaThumbUrl } from '@/lib/file'
import type { useSelectable } from '@/hooks/list'
import type { useMediaSelectionActions } from '@/hooks/media-selection'
import type { useMediaDownload } from '@/hooks/media-download'
import type { useDeleteMediaItem } from '@/hooks/media'
import { DataType } from '@/lib/data'
import type { IAudioWithFileId, IBucket, IFilter, IImageItem, ITag, IVideoItem } from '@/lib/interfaces'

export type MediaItem = IImageItem | IVideoItem

export type Selection = Pick<ShallowUnwrapRef<ReturnType<typeof useSelectable>>,
  'checked' | 'selectedIdSet' | 'shiftEffectingIdSet' | 'shouldSelect' | 'handleItemClick' | 'handleMouseOver' | 'toggleSelect'>

export const mediaSelectionKey: InjectionKey<{
  selection?: Selection
  view: (index: number) => void
}> = Symbol()

export const mediaCatalogKey: InjectionKey<{
  dataType: DataType.IMAGE | DataType.VIDEO | DataType.AUDIO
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

export function useMediaItem(props: { item: MediaItem | IAudioWithFileId; index: number }) {
  const { selection, view } = inject(mediaSelectionKey)!
  const catalog = inject(mediaCatalogKey)!
  const selected = computed(() => selection?.selectedIdSet.has(props.item.id))
  const selecting = computed(() => selection?.shiftEffectingIdSet.has(props.item.id))
  return {
    catalog,
    video: computed(() => catalog.dataType === DataType.VIDEO && 'durationMs' in props.item ? props.item : undefined),
    selection,
    view,
    thumbnail: computed(() => mediaThumbUrl(props.item.fileId, props.item.updatedAt)),
    selected,
    selecting,
    checked: computed(() => selecting.value ? selection?.shouldSelect : selected.value),
    click: (event: MouseEvent) => selection ? selection.handleItemClick(event, props.item, props.index, view) : view(props.index),
    mouseEnter: (event: MouseEvent) => selection?.handleMouseOver(event, props.index),
    toggle: (event: MouseEvent) => selection?.toggleSelect(event, props.item, props.index),
  }
}
