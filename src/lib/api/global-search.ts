import { GqlError } from '@/lib/api/gql-error'
import { getPeerBaseUrl } from '../device/login-peers'
import { getApiBaseUrl, getApiHeaders, getLocalServerPort, proxyUrlFor } from './api'
import { getDeviceRequestPath } from './device-path'
import { FileAction, fileQuery } from './file-action'
import { getFileId, tokenToKey } from './file'
import { gqlFetch, nativeGqlFetch, type GqlResult } from './gql-client'
import { gqlFetchPeer } from './peer-client'
import { managedFileUrl, managedGraphql } from './managed-proxy'
import { appGQL, chatSearchGQL, docsGQL, feedEntriesGQL, imagesGQL, notesGQL, videosGQL } from './query'
import type { GqlResultType, GqlVariablesType } from './graphql/operations'
import { encryptChatId } from '@/lib/chat/chat-route-id'
import { buildTextFilter } from '@/lib/search'
import type { LoginPeer } from '@/lib/device/login-peers'
import type { AccessFeature } from '@/lib/interfaces'

export const searchDomains = ['images', 'videos', 'docs', 'feeds', 'notes', 'chat'] as const
export type SearchDomain = (typeof searchDomains)[number]
type Image = GqlResultType<'imagesGQL'>['images'][number]
type Video = GqlResultType<'videosGQL'>['videos'][number]
type Doc = GqlResultType<'docsGQL'>['items'][number]
export type FileSearchHit =
  | { domain: 'images'; item: Image }
  | { domain: 'videos'; item: Video }
  | { domain: 'docs'; item: Doc }
export type ChatSearchHit = {
  domain: 'chat'
  item: { id: string; createdAt: string; text: string; conversation: string; isLocalChat: boolean; path: string }
}
export type SearchHit = FileSearchHit | ChatSearchHit
  | { domain: 'feeds'; item: GqlResultType<'feedEntriesGQL'>['items'][number] }
  | { domain: 'notes'; item: GqlResultType<'notesGQL'>['notes'][number] }

export type SearchDevice = { id: string; name: string } & (
  | { target: 'current' }
  | { target: 'local' }
  | { target: 'peer'; peer: LoginPeer }
  | { target: 'managed'; online: boolean }
)

const access: Record<FileSearchHit['domain'], AccessFeature> = { images: 'IMAGES', videos: 'VIDEOS', docs: 'DOCS' }
export const searchPageSize = 24

export async function loadSearchClient(device: SearchDevice, sessionUrlToken = '') {
  const scope = { mode: 'c' as const, id: getApiHeaders()['c-id'] }
  const base = device.target === 'peer' ? getPeerBaseUrl(device.peer)
    : device.target === 'local' ? `http://localhost:${getLocalServerPort()}` : getApiBaseUrl()
  async function execute<T>(document: string, variables?: Record<string, unknown>): Promise<T> {
    let result: GqlResult<T>
    if (device.target === 'peer') result = await gqlFetchPeer<T>(device.peer, document, variables)
    else if (device.target === 'managed') result = await managedGraphql<T>(device.id, document, variables)
    else if (device.target === 'local') result = await nativeGqlFetch<T>(document, variables)
    else result = await gqlFetch<T>(document, variables)
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    return result.data
  }
  const managed = device.target === 'managed'
  const { app } = await execute<GqlResultType<'appGQL'>>(managed ? '{ app { deviceName access } }' : appGQL)
  const key = tokenToKey(managed ? sessionUrlToken : app.urlToken)
  const fileId = (hit: FileSearchHit) =>
    getFileId(key, hit.item.path, hit.domain === 'docs' ? '' : hit.item.id, scope)
  const fileUrl = (id: string, query = '') => {
    const path = `/fs?id=${encodeURIComponent(id)}${fileQuery(FileAction.Preview, query)}`
    return proxyUrlFor(base, device.target === 'current' ? getDeviceRequestPath(path) : path)
  }
  const url = (hit: FileSearchHit, action = FileAction.Preview, query = '') => managed
    ? managedFileUrl(device.id, key, { type: 'MEDIA', id: hit.item.id }, action, query)
    : fileUrl(fileId(hit), query)
  let conversationNames: Map<string, string> | undefined
  const canSearchChat = !managed && key.length === 32
  const thumbnails = new WeakMap<FileSearchHit['item'], string>()
  return {
    name: app.deviceName || device.name,
    canSearch: (domain: SearchDomain) => domain === 'chat' ? canSearchChat : domain === 'feeds' || domain === 'notes'
      ? !managed
      : app.access.includes(access[domain]),
    async page(domain: SearchDomain, text: string, offset: number): Promise<{ hits: SearchHit[]; total: number }> {
      const query = buildTextFilter(text)
      const paging = { offset, limit: searchPageSize }
      if (domain === 'chat') {
        if (!canSearchChat || !query) return { hits: [], total: 0 }
        const data = await execute<GqlResultType<'chatSearchGQL'>>(chatSearchGQL, { ...paging, query, names: !conversationNames })
        conversationNames ??= new Map([
          ...(data.peers ?? []).map(peer => [`peer:${peer.id}`, peer.name] as const),
          ...(data.chatChannels ?? []).map(channel => [`channel:${channel.id}`, channel.name] as const),
        ])
        const textFilter = text.trim().toLowerCase()
        const hits = data.chatItems.map(({ id, fromId, toId, channelId, createdAt, content }): ChatSearchHit => {
          const peer = fromId === 'me' ? toId : fromId
          const conversationId = channelId ? `channel:${channelId}` : `peer:${peer || 'local'}`
          const text = content.__typename === 'ChatShareContent' ? content.name
            : content.text || content.items.map(item => item.attachment.fileName).filter(Boolean).join(', ')
          const match = text.toLowerCase().indexOf(textFilter)
          const start = Math.max(0, match - 32)
          const snippet = (start ? '…' : '') + text.slice(start, start + 160) + (text.length > start + 160 ? '…' : '')
          return { domain, item: {
            id, createdAt, text: snippet, conversation: conversationNames?.get(conversationId) || channelId || peer,
            isLocalChat: conversationId === 'peer:local',
            path: `/chat?${new URLSearchParams({ id: encryptChatId(conversationId, key), message: id })}`,
          } }
        })
        return { hits, total: data.chatCount }
      }
      if (domain === 'feeds') {
        const data = await execute<GqlResultType<'feedEntriesGQL'>>(feedEntriesGQL, { ...paging, query })
        return { hits: data.items.map((item) => ({ domain, item })), total: data.total }
      }
      if (domain === 'notes') {
        const data = await execute<GqlResultType<'notesGQL'>>(notesGQL, { ...paging, query: `${query} trash:false` })
        return { hits: data.notes.map((item) => ({ domain, item })), total: data.noteCount }
      }
      const variables = { ...paging, query: `${query} trash:false`, sortBy: 'UPDATED_AT_DESC' as const }
      if (domain === 'images') {
        const data = await execute<Required<GqlResultType<'imagesGQL'>>>(imagesGQL, variables)
        return { hits: data.images.map((item) => ({ domain, item })), total: data.imageCount }
      }
      if (domain === 'videos') {
        const data = await execute<Required<GqlResultType<'videosGQL'>>>(videosGQL, variables)
        return { hits: data.videos.map((item) => ({ domain, item })), total: data.videoCount }
      }
      const data = await execute<Required<GqlResultType<'docsGQL'>>>(docsGQL, variables)
      return { hits: data.items.map((item) => ({ domain, item })), total: data.total }
    },
    fileId: (hit: FileSearchHit) => fileId(hit),
    url,
    thumbnailUrl(hit: FileSearchHit) {
      const cached = managed ? thumbnails.get(hit.item) : undefined
      if (cached) return cached
      const query = '&size=SM&v=' + encodeURIComponent(hit.item.updatedAt)
      const thumbnail = managed ? url(hit, FileAction.Preview, query)
        : fileUrl(fileId(hit), query)
      if (managed) thumbnails.set(hit.item, thumbnail)
      return thumbnail
    },
  }
}
