import { provide, ref, shallowRef, watch, type InjectionKey } from 'vue'
import { audioSelectionQuery } from '@/hooks/audio-player'
import { showActionError } from '@/hooks/show-action-error'
import { removeAudioPlaylistItemsGQL } from '@/lib/api/mutation'
import { usePageScope } from '@/hooks/page-scope'
import { getGraphqlContextKey, gqlFetchOp, type GqlResult } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { GqlError } from '@/lib/api/gql-error'
import { HttpErrorCode } from '@/lib/api/http-error-code'
import { audioDiscoverGQL, audioPlaylistMembersGQL } from '@/lib/api/query'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { DataType } from '@/lib/data'
import { subscribeMediaLibraryUpdates } from '@/lib/media/library-updates'
import emitter from '@/plugins/eventbus'
import { buildQuery } from '@/lib/search'

export const removePlaylistTracksKey: InjectionKey<(ids: string[] | 'all') => Promise<void>> = Symbol()

export type AudioLibraryKind = 'artists' | 'playlists'

export function collectionQuery(kind: AudioLibraryKind, key: string) {
  return buildQuery([kind === 'artists'
    ? { name: 'artist', op: '=', value: key }
    : { name: 'playlist_id', op: '', value: key }])
}

export function audioData<T>(response: GqlResult<T>) {
  if (response.errors?.length) throw GqlError.fromGraphql(response.errors[0])
  return response.data
}

async function playlistTracks(id: string, active: () => boolean) {
  const ids: string[] = []
  const limit = 500
  for (let offset = 0; active(); offset += limit) {
    const { audioPlaylist, items } = audioData(await gqlFetchOp('audioPlaylistMembersGQL', audioPlaylistMembersGQL, { id, offset, limit }, { fresh: true }))
    if (!audioPlaylist) return
    for (const item of items) if (item.mediaId) ids.push(item.mediaId)
    if (items.length < limit || offset + limit >= audioPlaylist.itemCount) {
      return { name: audioPlaylist.name, ids, query: ids.length ? 'ids:' + ids.join(',') : '' }
    }
  }
}

export function useAudioLibrary(kind: AudioLibraryKind, item: string) {
  const overview = ref<GqlResultType<'audioDiscoverGQL'>>()
  const detail = ref<{ name: string; query: string; ids?: string[] }>()
  if (item && kind === 'artists') {
    detail.value = { name: item, query: collectionQuery(kind, item) }
    return { overview, detail, loading: ref(false), error: ref(''), refresh: undefined }
  }
  if (item) {
    const { result, ...state } = useAudioRequest(active => playlistTracks(item, active))
    provide(removePlaylistTracksKey, async ids => {
      try {
        const variables = { id: item, query: ids === 'all' ? 'all:true' : audioSelectionQuery(ids) }
        audioData(await gqlFetchOp('removeAudioPlaylistItemsGQL', removeAudioPlaylistItemsGQL, variables, { dedupe: false }))
        await state.refresh()
      } catch (error) {
        showActionError(error)
      }
    })
    return { overview, detail: result, ...state }
  }
  const { result, ...state } = useAudioRequest(async () => audioData(await gqlFetchOp('audioDiscoverGQL', audioDiscoverGQL, undefined, { fresh: true })))
  usePageScope(scope => {
    emitter.on('audio_history_changed', state.refresh)
    scope.onDispose(() => emitter.off('audio_history_changed', state.refresh))
  })
  return { overview: result, detail, ...state }
}

export function useAudioRequest<T>(load: ((active: () => boolean) => Promise<T>) | undefined) {
  const result = shallowRef<T>()
  const loading = ref(false)
  const error = ref('')
  let reload: (() => Promise<void>) | undefined
  if (load) usePageScope(scope => {
    let revision = 0
    const refresh = async () => {
      const current = ++revision
      const active = () => scope.active && current === revision
      loading.value = true
      error.value = ''
      try {
        const value = await load(active)
        if (active()) result.value = value
      } catch (e) {
        if (!active()) return
        result.value = undefined
        error.value = e instanceof GqlError ? e.message : HttpErrorCode.NetworkError
      } finally {
        if (active()) loading.value = false
      }
    }
    reload = refresh
    scope.onDispose(() => { reload = undefined })
    scope.onDispose(watch(getGraphqlContextKey, () => {
      result.value = undefined
      void refresh()
    }, { immediate: true }))
    scope.onDispose(subscribeMediaLibraryUpdates(DataType.AUDIO, refresh))
    scope.onDispose(graphqlSubscriptions.subscribe('accessUpdated', refresh))
    let connected = true
    scope.onDispose(graphqlSubscriptions.onConnectionChange(status => {
      if (status === null) return
      if (status && !connected) void refresh()
      connected = status
    }))
  })
  return { result, loading, error, refresh: () => reload?.() }
}
