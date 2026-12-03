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

import type { SubscriptionResults } from '@/lib/api/subscription-results'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import tapPhone from '@/plugins/tapphone'

export function useDeleteMedia() {
  const { t } = useI18n()
  const { mutate } = initMutation({ document: deleteMediaItemsGQL }, showActionError)
  let busy = false

  async function remove(type: string, query: string): Promise<boolean> {
    if (busy) return false
    busy = true
    let id: string | undefined
    let ended = false
    let shown = false
    const early = new Map<string, boolean>()
    let finish!: (success: boolean) => void
    const completion = new Promise<boolean>(resolve => { finish = resolve })
    const onResult = (event: SubscriptionResults['actionFinished'] | null) => {
      if (!event) {
        ended = true
        finish(false)
      } else if (!id) {
        early.set(event.confirmationId, event.success)
      } else if (event.confirmationId === id) {
        finish(event.success)
      }
    }
    emitter.on('media_action_finished', onResult)
    try {
      const result = await mutate({ type, query })
      const receipt = result?.data?.deleteMediaItems
      if (!receipt) return false
      id = receipt.confirmationId
      if (!id) return receipt.affectedCount > 0
      if (early.has(id)) return early.get(id)!
      if (ended || !graphqlSubscriptions.canReceive('actionFinished')) return false
      shown = true
      tapPhone(t('confirm_media_delete_on_iphone'))
      return await completion
    } finally {
      emitter.off('media_action_finished', onResult)
      if (shown) tapPhone('')
      busy = false
    }
  }
  return { remove }
}

export function useDeleteMediaItem() {
  const { remove } = useDeleteMedia()
  return async (type: string, item: IImageItem | IVideoItem | IAudio) => {
    const query = `ids:${item.id}`
    if (!(await remove(type, query))) return false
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
