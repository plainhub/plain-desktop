import { ref, watch } from 'vue'
import { usePageScope } from '@/hooks/page-scope'
import { getGraphqlContextKey, gqlFetchOp, type GqlResult } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import { HttpErrorCode } from '@/lib/api/http-error-code'
import { audioArtistsGQL, audioPlaylistMembersGQL, audioPlaylistsGQL } from '@/lib/api/query'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { DataType } from '@/lib/data'
import { subscribeMediaLibraryUpdates } from '@/lib/media/library-updates'
import { buildQuery } from '@/lib/search'

export type AudioLibraryKind = 'artists' | 'playlists'

interface Collection {
  key: string
  name: string
  itemCount: number
  cover: string
}

export function collectionQuery(kind: AudioLibraryKind, key: string) {
  return buildQuery([kind === 'artists'
    ? { name: 'artist', op: '=', value: key }
    : { name: 'playlist_id', op: '', value: key }])
}

function data<T>(response: GqlResult<T>) {
  if (response.errors?.length) throw GqlError.fromGraphql(response.errors[0])
  return response.data
}

async function collections(kind: AudioLibraryKind): Promise<Collection[]> {
  if (kind === 'artists') {
    const result = data(await gqlFetchOp('audioArtistsGQL', audioArtistsGQL, undefined, { fresh: true }))
    return result.audioArtists.map(({ name, itemCount, samplePath }) => ({ key: name, name, itemCount, cover: samplePath }))
  }
  const result = data(await gqlFetchOp('audioPlaylistsGQL', audioPlaylistsGQL, undefined, { fresh: true }))
  return result.audioPlaylists.map(({ id, name, itemCount, coverCandidatePaths }) => ({ key: id, name, itemCount, cover: coverCandidatePaths[0] ?? '' }))
}

async function playlistTracks(id: string, active: () => boolean) {
  const ids: string[] = []
  const limit = 500
  for (let offset = 0; active(); offset += limit) {
    const { audioPlaylist, items } = data(await gqlFetchOp('audioPlaylistMembersGQL', audioPlaylistMembersGQL, { id, offset, limit }, { fresh: true }))
    if (!audioPlaylist) return
    for (const item of items) if (item.mediaId) ids.push(item.mediaId)
    if (items.length < limit || offset + limit >= audioPlaylist.itemCount) {
      return { name: audioPlaylist.name, query: ids.length ? 'ids:' + ids.join(',') : '' }
    }
  }
}

export function useAudioLibrary(kind: AudioLibraryKind, item: string) {
  const entries = ref<Collection[]>([])
  const detail = ref<{ name: string; query: string }>()
  const loading = ref(false)
  const error = ref('')
  if (item && kind === 'artists') {
    detail.value = { name: item, query: collectionQuery(kind, item) }
  } else {
    usePageScope(scope => {
      let revision = 0
      async function refresh() {
        const current = ++revision
        const active = () => scope.active && current === revision
        loading.value = true
        error.value = ''
        try {
          if (item) {
            const result = await playlistTracks(item, active)
            if (active()) detail.value = result
          } else {
            const result = await collections(kind)
            if (active()) entries.value = result
          }
        } catch (e) {
          if (!active()) return
          detail.value = undefined
          entries.value = []
          error.value = e instanceof GqlError ? e.message : HttpErrorCode.NetworkError
        } finally {
          if (active()) loading.value = false
        }
      }
      scope.onDispose(watch(getGraphqlContextKey, () => {
        entries.value = []
        detail.value = undefined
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
  }
  return { entries, detail, loading, error }
}
