import { inject, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import { getGraphqlContextKey, gqlFetch } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import { HttpErrorCode } from '@/lib/api/http-error-code'
import { bucketsTagsGQL } from '@/lib/api/query'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { mediaGroups } from '@/lib/tag'
import type { IBucket, IMediaItemsActionedEvent, ITag } from '@/lib/interfaces'
import { subscribeMediaLibraryUpdates } from '@/lib/media/library-updates'
import emitter from '@/plugins/eventbus'

interface MediaFacets {
  tags: Ref<ITag[]>
  buckets: Ref<IBucket[]>
  refresh: () => Promise<void>
}

const mediaFacets = Symbol() as InjectionKey<Partial<Record<string, MediaFacets>>>

export function useMediaFacets() {
  return inject(mediaFacets, undefined)
}

export function provideMediaFacets(group: () => string | undefined) {
  const libraries: Partial<Record<string, MediaFacets>> = {}
  for (const type of Object.keys(mediaGroups) as (keyof typeof mediaGroups)[]) {
    const name = mediaGroups[type]
    libraries[name] = useLibraryFacets(type, () => group() === name)
  }
  provide(mediaFacets, libraries)
}

function useLibraryFacets(type: keyof typeof mediaGroups, active: () => boolean): MediaFacets {
  const { t } = useI18n()
  const tags = ref<ITag[]>([])
  const buckets = ref<IBucket[]>([])
  let load: (() => Promise<void>) | undefined

  watch([active, getGraphqlContextKey], ([enabled, context], previous, onCleanup) => {
    if (context !== previous?.[1]) {
      tags.value = []
      buckets.value = []
    }
    if (!enabled) return

    let revision = 0
    let connected = true
    const refresh = async () => {
      const request = ++revision
      try {
        const result = await gqlFetch<{ tags?: ITag[]; mediaBuckets?: IBucket[] }>(
          bucketsTagsGQL, { type, tagType: type }, { fresh: true },
        )
        if (load !== refresh || request !== revision || context !== getGraphqlContextKey()) return
        if (Array.isArray(result.data?.tags)) tags.value = result.data.tags
        if (Array.isArray(result.data?.mediaBuckets)) buckets.value = result.data.mediaBuckets
        for (const error of result.errors ?? []) {
          if (error.message === AccessErrorCode.NoPermission) {
            if (!result.data?.tags) tags.value = []
            if (!result.data?.mediaBuckets) buckets.value = []
          } else {
            toast(t(error.message), 'error')
            break
          }
        }
      } catch (error) {
        if (load !== refresh || request !== revision || context !== getGraphqlContextKey()) return
        if (error instanceof GqlError && error.canceled) return
        const message = error instanceof GqlError ? error.message : HttpErrorCode.NetworkError
        if (message === AccessErrorCode.NoPermission) {
          tags.value = []
          buckets.value = []
        } else toast(t(message), 'error')
      }
    }
    load = refresh
    const tagsChanged = (changed: string) => { if (changed === type) void refresh() }
    const itemsChanged = ({ type }: IMediaItemsActionedEvent) => tagsChanged(type)
    emitter.on('refetch_tags', tagsChanged)
    emitter.on('media_items_actioned', itemsChanged)
    const stopMedia = subscribeMediaLibraryUpdates(type, refresh)
    const stopAccess = graphqlSubscriptions.subscribe('accessUpdated', refresh)
    const stopConnection = graphqlSubscriptions.onConnectionChange(status => {
      if (status === null) return
      if (status && !connected) void refresh()
      connected = status
    })
    onCleanup(() => {
      load = undefined
      stopConnection()
      stopAccess()
      stopMedia()
      emitter.off('refetch_tags', tagsChanged)
      emitter.off('media_items_actioned', itemsChanged)
    })
    void refresh()
  }, { immediate: true })
  return { tags, buckets, refresh: async () => { await load?.() } }
}
