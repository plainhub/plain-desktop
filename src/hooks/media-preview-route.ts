import { computed, watch, type Ref } from 'vue'
import { useOpenMedia } from '@/hooks/open-media'
import { GqlError } from '@/lib/api/gql-error'
import { DataType } from '@/lib/data'
import { getFileId, getFileUrl } from '@/lib/api/file'
import { gqlFetch } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { usePageScope, type PageScope } from '@/hooks/page-scope'
import { showActionError } from '@/hooks/show-action-error'
import { imagesGQL, mediaPlayHistoryGQL, videosGQL } from '@/lib/api/query'
import type { IImage, IImageItem, IVideo, IVideoItem } from '@/lib/interfaces'
import type { ISource } from '@/components/lightbox/types'
import { mediaFileName } from '@/lib/media/file-name'
import { useTempStore } from '@/stores/temp'

type MediaRow = IImage | IVideo
type MediaItem = IImageItem | IVideoItem

export function useMediaPreviewRoute(
  kind: DataType.IMAGE | DataType.VIDEO,
  items: Readonly<Ref<readonly MediaItem[]>>,
  loading: Readonly<Ref<boolean>>,
  trashed: () => boolean,
) {
  const store = useTempStore()
  const isImage = kind === DataType.IMAGE
  let activePage: PageScope
  usePageScope(scope => {
    activePage = scope
    if (isImage) return
    const stop = watch(items, (rows, previous) => {
      const before = new Set(previous)
      const batch = rows.filter(row => !before.has(row))
      if (batch.length) void loadPositions(batch, scope)
    })
    scope.onDispose(stop)
  })
  async function loadPositions(rows: { id: string; positionMs?: number }[], scope: PageScope) {
    const byId = new Map(rows.map(row => [row.id, row]))
    try {
      const { data, errors } = await gqlFetch<GqlResultType<'mediaPlayHistoryGQL'>>(
        mediaPlayHistoryGQL, { query: 'type:VIDEO ids:' + JSON.stringify([...byId.keys()].join(',')), offset: 0, limit: byId.size }, { fresh: true },
      )
      if (!scope.active) return
      if (errors?.length) throw GqlError.fromGraphql(errors[0])
      for (const { mediaId, positionMs } of data.mediaPlayHistory) {
        const row = byId.get(mediaId)
        if (row) row.positionMs ??= positionMs
      }
    } catch (error) {
      if (scope.active && !(error instanceof GqlError && error.canceled)) showActionError(error)
    }
  }
  function source(item: MediaRow | MediaItem): ISource {
    const fileId = 'fileId' in item ? item.fileId : getFileId(store.urlTokenKey, item.path, item.id)
    return {
      fileId, src: getFileUrl(fileId),
      name: mediaFileName(item), durationMs: 'durationMs' in item ? item.durationMs : 0,
      size: item.size, path: item.path, trashed: trashed(), type: kind, data: item,
    }
  }
  async function lookup(id: string) {
    const scope = activePage
    const { data, errors } = await gqlFetch<{ images?: IImage[], videos?: IVideo[] }>(
      isImage ? imagesGQL : videosGQL,
      { query: 'ids:' + JSON.stringify(id) + (trashed() ? ' trash:true' : ''), offset: 0, limit: 1, sortBy: 'TAKEN_AT_DESC' },
    )
    if (errors?.length) throw GqlError.fromGraphql(errors[0])
    const item = (isImage ? data?.images : data?.videos)?.find(row => row.id === id)
    if (item && !isImage && scope.active) void loadPositions([item], scope)
    return item ? source(item) : undefined
  }
  return useOpenMedia(computed(() => items.value.map(source)), {
    lookup: computed(() => loading.value ? undefined : lookup),
  }).open
}
