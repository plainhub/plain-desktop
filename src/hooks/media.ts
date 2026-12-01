import { AccessErrorCode } from '@/lib/api/access-error-code'
import { showActionError } from '@/hooks/show-action-error'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import { promptModal } from '@/components/modal'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import { deleteMediaItemsGQL, initMutation, moveMediaItemsGQL } from '@/lib/api/mutation'
import emitter from '@/plugins/eventbus'
import type { DataType } from '@/lib/data'
import { encodeBase64 } from '@/lib/strutil'
import type { MainState } from '@/stores/main'
import { buildQuery } from '@/lib/search'
import { selectAllQuery } from '@/hooks/list'
import { replacePath } from '@/plugins/router'
import type { IAudio, IBucket, IImageItem, ITag, IVideoItem } from '@/lib/interfaces'
import { ref } from 'vue'
import { bucketsTagsGQL, initLazyQuery } from '@/lib/api/query'

import { isSystemPhotoPath } from '@/lib/media/trash-path'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import tapPhone from '@/plugins/tapphone'

const pendingPhotoTimeoutMs = 120_000

export function useDeleteMedia() {
  const { t } = useI18n()
  const { mutate, loading } = initMutation({ document: deleteMediaItemsGQL }, showActionError)
  const waiting = ref(false)

  async function remove(type: string, query: string, mayNeedPhone: boolean): Promise<boolean> {
    if (waiting.value || loading.value) return false
    if (!mayNeedPhone) {
      const result = await mutate({ type, query })
      return (result?.data?.deleteMediaItems?.affectedCount ?? 0) > 0
    }

    waiting.value = true
    let id: string | undefined
    let resolveResult: ((success: boolean) => void) | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    let shown = false
    const early = new Map<string, boolean>()
    const unsubscribe = graphqlSubscriptions.subscribe('actionFinished', (event) => {
      if (id) {
        if (event.confirmationId === id) resolveResult?.(event.success)
      } else {
        early.set(event.confirmationId, event.success)
        if (early.size > 16) early.delete(early.keys().next().value!)
      }
    })
    try {
      if (!(await graphqlSubscriptions.waitForField('actionFinished', 5_000))) {
        toast(t('offline'), 'error')
        return false
      }
      const result = await mutate({ type, query })
      const receipt = result?.data?.deleteMediaItems
      if (!receipt) return false
      id = receipt.confirmationId ?? undefined
      if (!id) return receipt.affectedCount > 0
      if (early.has(id)) return early.get(id)!
      const completion = new Promise<boolean>(resolve => {
        resolveResult = resolve
        timeout = setTimeout(() => resolve(false), pendingPhotoTimeoutMs)
      })
      tapPhone(t('confirm_media_delete_on_iphone'))
      shown = true
      return await completion
    } finally {
      clearTimeout(timeout)
      unsubscribe()
      if (shown) tapPhone('')
      waiting.value = false
    }
  }
  return { remove }
}

export function useDeleteMediaItem() {
  const { remove } = useDeleteMedia()
  return async (type: string, item: IImageItem | IVideoItem | IAudio) => {
    const query = `ids:${item.id}`
    if (!(await remove(type, query, isSystemPhotoPath(item.path)))) return false
    emitter.emit('media_items_actioned', { type, action: 'DELETE', id: item.id, query })
    return true
  }
}

export const useMoveItems = () => {
  const { t } = useI18n()
  const moveType = ref('')
  const moveQuery = ref('')

  const { mutate: doMove, loading: moveLoading, onDone: onMoveDone } = initMutation({ document: moveMediaItemsGQL }, showActionError)
  onMoveDone(() => {
    const type = moveType.value
    const q = moveQuery.value
    emitter.emit('media_items_actioned', { type, action: 'move', query: q })
  })

  return {
    moveLoading,
    moveItems: (type: string, ids: string[], realAllChecked: boolean, query: string) => {
      let q: string
      if (!realAllChecked) {
        if (ids.length === 0) {
          toast(t('select_first'), 'error')
          return
        }
        q = `ids:${ids.join(',')}`
      } else {
        q = selectAllQuery(query)
      }
      moveType.value = type
      moveQuery.value = q
      return q
    },
    doMoveItems: (destDir: string) => {
      doMove({ type: moveType.value, query: moveQuery.value, destDir })
    },
  }
}

export const useMoveToFolder = (modalId: string) => {
  const { t } = useI18n()
  const { moveLoading, moveItems, doMoveItems } = useMoveItems()
  const onMoveClick = async (type: string, ids: string[], realAllChecked: boolean, query: string) => {
    const q = moveItems(type, ids, realAllChecked, query)
    if (q === undefined) return
    const destDir = await promptModal<string | undefined>(DirectoryPickerModal, {
      title: t('move_to_folder'),
      modalId,
    })
    if (typeof destDir !== 'string' || !destDir.trim()) return
    doMoveItems(destDir.trim())
  }
  return { moveLoading, onMoveClick }
}


export const useBuckets = (type: DataType) => {
  const path = ({
    AUDIO: 'audios',
    IMAGE: 'images',
    VIDEO: 'videos',
    DOC: 'docs',
  } as Record<string, string>)[type as string]
  return {
    view(mainStore: MainState, id: string) {
      const q = buildQuery([
        {
          name: 'bucket_id',
          op: '',
          value: id,
        },
      ])
      replacePath(mainStore, `/${path}?q=${encodeBase64(q)}`)
    },
  }
}

export const useBucketsTags = (type: DataType) => {
  const tags = ref<ITag[]>([])
  const buckets = ref<IBucket[]>([])
  const { t } = useI18n()
  const { fetch } = initLazyQuery({
    handle: async (data: { tags: ITag[]; mediaBuckets: IBucket[] }, error: string) => {
      if (error === AccessErrorCode.NoPermission) {
        tags.value = []
        buckets.value = []
      } else if (error) {
        toast(t(error), 'error')
      } else {
        if (data) {
          tags.value = data.tags
          buckets.value = data.mediaBuckets
        }
      }
    },
    document: bucketsTagsGQL,
    variables: {
      type,
      tagType: type,
    },
  })

  return {
    tags,
    buckets,
    fetch,
  }
}
