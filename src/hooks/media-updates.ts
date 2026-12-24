import { DataType } from '@/lib/data'
import { usePageScope } from '@/hooks/page-scope'
import type { useMediaList } from '@/hooks/media-list'
import type { MediaRoute } from '@/hooks/media-route'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { directoryWithinRoot, getDirFromPath } from '@/lib/file-path'
import { mediaRemovalActions, type IMediaItemsActionedEvent } from '@/lib/interfaces'
import { subscribeMediaLibraryUpdates } from '@/lib/media/library-updates'
import { mediaFileFilters } from '@/lib/media/file-filters'
import { createRefreshScheduler } from '@/lib/refresh-scheduler'
import emitter from '@/plugins/eventbus'
import type { IUploadItem } from '@/stores/temp'

type MediaUpdates = Pick<ReturnType<typeof useMediaList>, 'items' | 'selection' | 'catalog' | 'refresh'>

export function useMediaUpdates({ dataType, filter }: MediaRoute, { items, selection, catalog, refresh }: MediaUpdates) {
  const { buckets, fetchBucketsTags } = catalog
  const fileFilter = mediaFileFilters[dataType]
  const tagsUpdated = (event: { type: string }) => { if (event.type === dataType) refresh() }
  function getActionedItemIds(e: IMediaItemsActionedEvent): Set<string> | null {
    if (e.id) return new Set([e.id])
    if (e.query?.startsWith('ids:')) {
      const ids = e.query.slice(4).split(',').filter(Boolean)
      return ids.length > 0 ? new Set(ids) : null
    }
    return null
  }

  const mediaItemsActionedHandler = (e: IMediaItemsActionedEvent) => {
    if (e.type !== dataType) return
    if (e.action === 'upload') {
      refresh()
      return
    }
    if (mediaRemovalActions.has(e.action)) {
      const idsToRemove = getActionedItemIds(e)
      if (idsToRemove) {
        selection.realAllChecked.value = false
        const remaining = items.value.filter((it) => !idsToRemove.has(it.id))
        const removed = items.value.length - remaining.length
        if (removed) {
          items.value = remaining
          selection.total.value = Math.max(0, selection.total.value - removed)
        }
        return
      }
    }
    selection.clearSelection()
    refresh()
  }
  const libraryUpdated = () => {
    fetchBucketsTags?.(undefined, { force: true, latest: true })
    refresh()
  }
  const refetchTagsHandler = (type: string) => { if (type === dataType) fetchBucketsTags?.() }
  const uploadRefresh = createRefreshScheduler(() => {
    emitter.emit('media_items_actioned', { type: dataType, action: 'upload', query: '' })
  })
  const uploadTaskDoneHandler = (r: IUploadItem) => {
    if (r.status !== 'done' || !fileFilter(r.fileName)) return
    const shouldRefresh = !filter.bucketId || buckets.value.some((b) =>
      b.id === filter.bucketId && b.coverItems.some(({ path }) => directoryWithinRoot(r.dir, getDirFromPath(path)))
    )
    if (shouldRefresh) uploadRefresh.schedule()
  }

  usePageScope(scope => {
    fetchBucketsTags?.()
    scope.onDispose(subscribeMediaLibraryUpdates(dataType, libraryUpdated, { leading: dataType === DataType.IMAGE }))
    scope.onDispose(graphqlSubscriptions.subscribe('accessUpdated', libraryUpdated))
    emitter.on('item_tags_updated', tagsUpdated)
    emitter.on('items_tags_updated', tagsUpdated)
    emitter.on('media_items_actioned', mediaItemsActionedHandler)
    emitter.on('upload_task_done', uploadTaskDoneHandler)
    if (fetchBucketsTags) emitter.on('refetch_tags', refetchTagsHandler)
    scope.onDispose(() => {
      uploadRefresh.dispose()
      emitter.off('item_tags_updated', tagsUpdated)
      emitter.off('items_tags_updated', tagsUpdated)
      emitter.off('media_items_actioned', mediaItemsActionedHandler)
      emitter.off('upload_task_done', uploadTaskDoneHandler)
      if (fetchBucketsTags) emitter.off('refetch_tags', refetchTagsHandler)
    })
  })
}
