import { computed, type Ref } from 'vue'
import { useOpenMedia } from '@/hooks/open-media'
import { GqlError } from '@/lib/api/gql-error'
import { DataType } from '@/lib/data'
import { getFileId, getFileUrl } from '@/lib/api/file'
import { gqlFetch } from '@/lib/api/gql-client'
import { imagesGQL, videosGQL } from '@/lib/api/query'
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
  function source(item: MediaRow | MediaItem): ISource {
    const fileId = 'fileId' in item ? item.fileId : getFileId(store.urlTokenKey, item.path, item.id)
    return {
      fileId, src: getFileUrl(fileId),
      name: mediaFileName(item), durationMs: 'durationMs' in item ? item.durationMs : 0,
      size: item.size, path: item.path, trashed: trashed(), type: kind, data: item,
    }
  }
  async function lookup(id: string) {
    const { data, errors } = await gqlFetch<{ images?: IImage[], videos?: IVideo[] }>(
      isImage ? imagesGQL : videosGQL,
      { query: 'ids:' + JSON.stringify(id) + (trashed() ? ' trash:true' : ''), offset: 0, limit: 1, sortBy: 'TAKEN_AT_DESC' },
    )
    if (errors?.length) throw GqlError.fromGraphql(errors[0])
    const item = (isImage ? data?.images : data?.videos)?.find(row => row.id === id)
    return item ? source(item) : undefined
  }
  return useOpenMedia(computed(() => items.value.map(source)), {
    lookup: computed(() => loading.value ? undefined : lookup),
  }).open
}
