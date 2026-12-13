import { computed } from 'vue'
import { usePageScope } from '@/hooks/page-scope'
import { useKeyEvents } from '@/hooks/key-events'
import { selectAllQuery, useDelete, type useSelectable } from '@/hooks/list'
import { useDeleteMedia, useMoveToFolder } from '@/hooks/media'
import type { MediaRoute } from '@/hooks/media-route'
import { useMediaRestore, useMediaTrash } from '@/hooks/media-trash'
import { deleteMediaItemsGQL } from '@/lib/api/mutation'
import { mediaGroups } from '@/lib/tag'
import emitter from '@/plugins/eventbus'

export function useMediaSelectionActions(route: MediaRoute, selection: ReturnType<typeof useSelectable>) {
  const { dataType, filter, limit, page, q, gotoPage } = route
  const { realAllChecked, selectedIds, total, selectAll, clearSelection } = selection
  const query = computed(() => realAllChecked.value ? selectAllQuery(q.value) : `ids:${selectedIds.value.join(',')}`)
  const { remove } = useDeleteMedia()
  const deletion = useDelete(deleteMediaItemsGQL, selection, q, query => {
    emitter.emit('media_items_actioned', { type: dataType, action: 'DELETE', query })
  }, dataType, query => remove(dataType, query))
  const { trash, trashLoading } = useMediaTrash()
  const { restore, restoreLoading } = useMediaRestore()
  const { moveLoading, onMoveClick } = useMoveToFolder(`move-${mediaGroups[dataType]}-picker`)

  function trashSelected() {
    if (filter.trash) deletion.deleteItems()
    else void trash(dataType, query.value)
  }
  const { keyDown, keyUp } = useKeyEvents(total, limit, page, selectAll, clearSelection, gotoPage, trashSelected)
  usePageScope(scope => {
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    scope.onDispose(() => {
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
    })
  })

  return {
    ...deletion, trash, trashLoading, restore, restoreLoading, moveLoading, query,
    trashSelected,
    restoreSelected: () => restore(dataType, query.value),
    moveSelected: () => onMoveClick(dataType, selectedIds.value, realAllChecked.value, query.value),
  }
}
