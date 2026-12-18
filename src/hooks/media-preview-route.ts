import { computed, toRaw, watch, type Ref } from 'vue'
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
  loadMore?: () => boolean,
) {
  const store = useTempStore()
  const isImage = kind === DataType.IMAGE
  // Sources built by this page; lets the list grow an open preview without
  // touching a lightbox opened by another page.
  const owned = new WeakSet<ISource>()
  let activePage: PageScope
  usePageScope(scope => {
    activePage = scope
    const stop = watch(items, (rows, previous) => {
      appendLoadedSources(rows, previous)
      if (isImage) return
      const before = new Set(previous)
      const batch = rows.filter(row => !before.has(row))
      if (batch.length) void loadPositions(batch, scope)
    })
    scope.onDispose(stop)
  })
  // A page appended to the list while the preview stays open belongs into the
  // preview too, so browsing continues instead of wrapping at the old end.
  function appendLoadedSources(rows: readonly (MediaRow | MediaItem)[], previous: readonly (MediaRow | MediaItem)[]) {
    if (rows.length <= previous.length) return
    // Only a tail append belongs to the preview — a replaced or reordered list does not.
    if (!previous.every((row, index) => rows[index]?.id === row.id)) return
    const box = store.lightbox
    if (!box.visible || box.sources.length === 0) return
    const first = box.sources[0]
    if (!first || !owned.has(toRaw(first))) return
    const known = new Set(box.sources.map(item => item.data?.id))
    const added: ISource[] = []
    for (const row of rows) {
      if (known.has(row.id)) continue
      known.add(row.id)
      added.push(source(row))
    }
    if (added.length) box.sources.push(...added)
  }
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
    const created: ISource = {
      fileId, src: getFileUrl(fileId),
      name: mediaFileName(item), durationMs: 'durationMs' in item ? item.durationMs : 0,
      size: item.size, path: item.path, trashed: trashed(), type: kind, data: item,
    }
    owned.add(created)
    return created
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
    loadMore,
  }).open
}
