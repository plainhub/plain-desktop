import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useGlobalSearch } from '@/hooks/global-search'
import { loadSearchClient } from '@/lib/api/global-search'
import { GqlError } from '@/lib/api/gql-error'
import { FileAction } from '@/lib/api/file-action'
import { appGQL, chatSearchGQL, docsGQL, feedEntriesGQL, imagesGQL, notesGQL, videosGQL } from '@/lib/api/query'
import { filePathFromResourceId } from '@/lib/api/resource-link'
import { decryptChatId } from '@/lib/chat/chat-route-id'
import { chachaDecrypt } from '@/lib/api/crypto'
import { loginPeers, type LoginPeer } from '@/lib/device/login-peers'
import type { IApp } from '@/lib/interfaces'
import type { GqlResultType } from '@/lib/api/graphql/operations'

const transport = vi.hoisted(() => ({ current: vi.fn(), local: vi.fn(), remote: vi.fn(), remoteId: '', authToken: '' }))
vi.mock('@/lib/api/gql-client', () => ({
  gqlFetch: transport.current, nativeGqlFetch: transport.local, encryptedGqlPost: transport.remote,
  GqlError: class extends Error { constructor(message: string, readonly status?: number) { super(message) } },
}))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {} }))
vi.mock('@/lib/api/api', () => ({
  getApiBaseUrl: () => 'https://current.example.test',
  getApiHeaders: () => ({ 'c-id': '706c6169-80ec-82ce-9052-221375ddf943' }),
  getLocalServerPort: () => 8080,
  getProxyUrl: (path: string) => path,
  proxyUrlFor: (base: string, path: string) => base + path,
  deviceBaseUrl: (host: string) => `https://${host}`,
}))
vi.mock('@/lib/device/client-id', () => ({ getDesktopClientId: () => '706c6169-185c-8ca2-84a2-2e1dbaf20a51', getRemoteClientId: () => transport.remoteId }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/device/current', () => ({ getCurrentAuthToken: () => transport.authToken }))
vi.mock('@/lib/device/login-peers', async original => ({
  ...(await original<typeof import('@/lib/device/login-peers')>()),
  loginPeers: (await import('vue')).ref([]),
}))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))
vi.mock('@/hooks/native-resource-url', () => ({ nativeResourceUrl: vi.fn() }))

const peer = {
  id: '706c6169-0001-8000-8000-000000000002', name: 'Archive', ip: 'archive.example.test', port: 443, token: 'peer-login', online: false,
} as LoginPeer
const current = { clientId: '706c6169-779f-8757-8e85-f54f67c3c988', deviceName: 'Current' } as IApp
const key = new Uint8Array(32).fill(9)
const app = { deviceName: 'Archive', access: ['DOCS'], urlToken: btoa(String.fromCharCode(...key)) }
const doc = { id: 'doc', title: 'Search result.txt', path: '/docs/result.txt' }
let scope: ReturnType<typeof effectScope>

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', { fileIdMap: new Map() })
  vi.stubGlobal('__IS_TAURI__', false)
  transport.remoteId = ''
  transport.authToken = ''
  loginPeers.value = []
  scope = effectScope()
})

afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
})

it('queries the authorized peer and seals preview URLs with that device’s session credential', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  transport.local.mockResolvedValueOnce({ data: { app } }).mockResolvedValueOnce({ data: { items: [doc], total: 32 } })
  const client = await loadSearchClient({ id: peer.id, name: peer.name, target: 'peer', peer })
  expect(client.canSearch('images')).toBe(false)
  expect(client.canSearch('docs')).toBe(true)
  const { hits, total } = await client.page('docs', 'Trip: notes', 24)
  expect(total).toBe(32)
  expect(transport.current).not.toHaveBeenCalled()
  expect(transport.remote).not.toHaveBeenCalled()
  expect(transport.local).toHaveBeenNthCalledWith(1, appGQL, undefined, undefined, { kind: 'PEER', peerId: peer.id })
  expect(transport.local).toHaveBeenNthCalledWith(2, docsGQL, {
    query: 'text:Trip:\\ notes trash:false', offset: 24, limit: 24, sortBy: 'UPDATED_AT_DESC',
  }, undefined, { kind: 'PEER', peerId: peer.id })
  const hit = hits[0]
  if (hit.domain !== 'docs') throw new Error('Expected a document')
  const url = new URL(client.url(hit))
  expect(url.origin).toBe('https://archive.example.test')
  expect(url.searchParams.get('action')).toBe('PREVIEW')
  const envelope = url.searchParams.get('id')!
  expect(envelope).toMatch(/^c\.706c6169-80ec-82ce-9052-221375ddf943\./)
  expect(filePathFromResourceId(key, envelope)).toBe(doc.path)
  expect(() => filePathFromResourceId(new Uint8Array(32).fill(7), envelope)).toThrow()
})

it.each(['images', 'videos'] as const)('uses ordinary media references for local and remote %s thumbnails', async (domain) => {
  vi.stubGlobal('__IS_TAURI__', true)
  const hit = { domain, item: {
    ...doc, durationMs: 1000, size: 500, bucketId: 'bucket', createdAt: '', updatedAt: '', tags: [],
  } }
  const local = { id: 'local', name: 'Local', target: 'local' as const }
  transport.local.mockResolvedValue({ data: { app } })
  transport.remote.mockResolvedValue({ data: { app } })
  const passive = await loadSearchClient(local)
  expect(new URL(passive.url(hit)).searchParams.get('id')).toMatch(/^c\.706c6169-80ec-82ce-9052-221375ddf943\./)
  const explicit = await loadSearchClient(local)
  const remote = await loadSearchClient({ id: peer.id, name: peer.name, target: 'peer', peer })
  const readType = (url: string) => {
    const id = new URL(url).searchParams.get('id')!
    const [mode, ...parts] = id.split('.')
    const bytes = Uint8Array.from(atob(parts.pop()!.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
    const aad = new TextEncoder().encode(`FS.${mode}.${parts.join('.')}`)
    return JSON.parse(chachaDecrypt(key, bytes, aad)).type
  }
  expect(readType(passive.thumbnailUrl(hit))).toBe('MEDIA')
  expect(readType(explicit.thumbnailUrl(hit))).toBe('MEDIA')
  expect(readType(explicit.url(hit))).toBe('MEDIA')
  expect(readType(remote.thumbnailUrl(hit))).toBe('MEDIA')
  vi.stubGlobal('__IS_TAURI__', false)
  expect(readType(explicit.thumbnailUrl(hit))).toBe('MEDIA')
})

it('routes managed search through the current origin and reuses session-scoped thumbnail URLs', async () => {
  transport.authToken = 'browser-session'
  transport.remote.mockResolvedValue({ data: { app: { deviceName: 'Managed', access: ['DOCS'] } } })
  const client = await loadSearchClient({ id: 'managed', name: 'Managed', target: 'managed', online: true }, app.urlToken)
  expect(transport.remote).toHaveBeenCalledWith('https://current.example.test/proxy/managed/graphql', 'browser-session', '{ app { deviceName access } }', undefined, undefined)
  const hit = { domain: 'docs' as const, item: { ...doc, updatedAt: '2026-01-01' } as GqlResultType<'docsGQL'>['items'][number] }
  const thumbnail = client.thumbnailUrl(hit)
  expect(client.thumbnailUrl(hit)).toBe(thumbnail)
  const download = new URL(client.url(hit, FileAction.Download))
  expect(download.pathname).toBe('/proxy/managed/fs')
  expect(download.searchParams.get('action')).toBe('DOWNLOAD')
  const [mode, owner, encoded] = download.searchParams.get('id')!.split('.')
  const bytes = Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))
  const aad = new TextEncoder().encode(`FS.${mode}.${owner}`)
  expect(JSON.parse(chachaDecrypt(key, bytes, aad))).toEqual({ type: 'MEDIA', id: doc.id })
})

it('rejects Desktop managed search without using a browser proxy or a different peer target', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  await expect(loadSearchClient({ id: 'managed', name: 'Managed', target: 'managed', online: true }, app.urlToken)).rejects.toThrow('Native peer-proxy GraphQL is unsupported')
  expect(transport.current).not.toHaveBeenCalled()
  expect(transport.local).not.toHaveBeenCalled()
  expect(transport.remote).not.toHaveBeenCalled()
})

it('adds managed results without restarting the current search when device discovery finishes', async () => {
  transport.authToken = 'browser-session'
  const discovery = Promise.withResolvers<{ data: { peers: { id: string; name: string; managed: boolean; online: boolean }[] } }>()
  transport.current.mockImplementation((query: string) => {
    if (query === '{ peers { id name online managed } }') return discovery.promise
    return Promise.resolve({ data: query === appGQL ? { app } : { items: [doc], total: 1 } })
  })
  transport.remote.mockImplementation((_url: string, _token: string, query: string) => Promise.resolve({
    data: query === docsGQL ? { items: [doc], total: 1 } : { app },
  }))
  const search = scope.run(() => useGlobalSearch(ref({ ...current, urlToken: app.urlToken }), () => 'Local'))!
  search.domain.value = 'docs'
  search.submit('result')
  await vi.waitFor(() => expect(search.total.value).toBe(1))
  discovery.resolve({ data: { peers: [{ id: 'managed', name: 'Archive', managed: true, online: true }] } })
  await vi.waitFor(() => expect(search.total.value).toBe(2))
  expect(transport.current.mock.calls.filter(([query]) => query === docsGQL)).toHaveLength(1)
  expect(transport.remote.mock.calls.every(([url]) => url === 'https://current.example.test/proxy/managed/graphql')).toBe(true)
})

it('keeps failures isolated by device and searches notes and feeds with authorized file types', async () => {
  loginPeers.value = [peer]
  transport.current
    .mockResolvedValueOnce({ data: { app } })
    .mockResolvedValueOnce({ data: { items: [doc], total: 1 } })
    .mockResolvedValueOnce({ data: { items: [{ id: 'entry', title: 'Feed result' }], total: 3 } })
    .mockResolvedValueOnce({ data: { notes: [{ id: 'note', title: 'Note result' }], noteCount: 7 } })
    .mockResolvedValueOnce({ data: { chatItems: [], chatCount: 0, peers: [], chatChannels: [] } })
  transport.remote.mockRejectedValue(new GqlError('unreachable'))
  const search = scope.run(() => useGlobalSearch(ref(current), () => 'Local'))!
  search.submit('result')
  await vi.waitFor(() => expect(search.groups.value.map((group) => group.status)).toEqual(['ready', 'offline']))
  await vi.waitFor(() => expect(search.total.value).toBe(11))
  expect(search.groups.value[0].pages.map((page) => [page.domain, page.hits[0]?.item.id]))
    .toEqual([['docs', 'doc'], ['feeds', 'entry'], ['notes', 'note'], ['chat', undefined]])
  expect(transport.current.mock.calls.slice(1)).toEqual([
    [docsGQL, { query: 'result trash:false', offset: 0, limit: 24, sortBy: 'UPDATED_AT_DESC' }],
    [feedEntriesGQL, { query: 'result', offset: 0, limit: 24 }],
    [notesGQL, { query: 'result trash:false', offset: 0, limit: 24 }],
    [chatSearchGQL, { query: 'result', offset: 0, limit: 24, names: true }],
  ])
})

it('limits each search to its selected type until All is selected', async () => {
  transport.current.mockImplementation((document: string) => Promise.resolve({
    data: document === appGQL ? { app: { ...app, access: ['IMAGES', 'DOCS'] } } : { items: [], total: 0, images: [], imageCount: 0, notes: [], noteCount: 0 },
  }))
  const search = scope.run(() => useGlobalSearch(ref(current), () => 'Local'))!

  search.domain.value = 'images'
  search.submit('travel')
  await vi.waitFor(() => expect(transport.current.mock.calls.map(([document]) => document)).toEqual([appGQL, imagesGQL]))

  search.domain.value = 'docs'
  search.submit('beach')
  await vi.waitFor(() => expect(transport.current.mock.calls.map(([document]) => document)).toEqual([appGQL, imagesGQL, appGQL, docsGQL]))

  search.reset()
  transport.current.mockClear()
  search.domain.value = 'all'
  search.submit('travel')
  await vi.waitFor(() => expect(transport.current.mock.calls.map(([document]) => document)).toEqual([appGQL, imagesGQL, docsGQL, feedEntriesGQL, notesGQL, chatSearchGQL]))
})

it('searches both devices and uses the sole remaining device when the other is removed', async () => {
  loginPeers.value = [peer]
  const remoteDoc = { ...doc, title: 'Remote result.txt', path: '/docs/remote.txt' }
  transport.current.mockImplementation((query: string) => Promise.resolve({
    data: query === appGQL ? { app } : { items: [doc], total: 1 },
  }))
  transport.remote.mockImplementation((_url: string, _token: string, query: string) => Promise.resolve({
    data: query === appGQL ? { app } : { items: [remoteDoc], total: 1 },
  }))
  const search = scope.run(() => useGlobalSearch(ref(current), () => 'Local'))!
  search.domain.value = 'docs'
  search.submit('result')
  await vi.waitFor(() => expect(search.total.value).toBe(2))
  expect(search.groups.value.map((group) => {
    const hit = group.pages[0].hits[0]
    return [group.device.id, hit.domain === 'docs' && hit.item.path]
  }))
    .toEqual([[current.clientId, doc.path], [peer.id, remoteDoc.path]])

  search.select(current.clientId, false)
  await vi.waitFor(() => expect(search.groups.value.map(({ device }) => device.id)).toEqual([peer.id]))
  loginPeers.value = []
  await vi.waitFor(() => {
    expect(search.groups.value.map(({ device }) => device.id)).toEqual([current.clientId])
    expect(search.total.value).toBe(1)
  })
})

it.each(['', peer.id])('excludes the browser identity from search devices with remote binding %j', async (remoteId) => {
  transport.remoteId = remoteId
  transport.authToken = 'browser-session'
  transport.current.mockImplementation((query: string) => Promise.resolve({
    data: query === '{ peers { id name online managed } }'
      ? { peers: [{ id: 'managed', name: 'Archive', managed: true, online: true }] }
      : query === appGQL ? { app } : { items: [doc], total: 1 },
  }))
  transport.remote.mockImplementation((_url: string, _token: string, query: string) => Promise.resolve({
    data: query === docsGQL ? { items: [doc], total: 1 } : { app },
  }))
  const connected = { ...current, clientId: peer.id, urlToken: app.urlToken }
  const search = scope.run(() => useGlobalSearch(ref(connected), () => 'Local'))!
  await vi.waitFor(() => expect(search.devices.value).toEqual([
    { id: peer.id, name: current.deviceName, target: 'current' },
    { id: 'managed', name: 'Archive', online: true, target: 'managed' },
  ]))
  search.domain.value = 'docs'
  search.submit('result')
  await vi.waitFor(() => expect(search.total.value).toBe(2))
  expect(search.targets.value.map(({ target }) => target)).toEqual(['current', 'managed'])
  expect(search.groups.value.map(({ device }) => device.target)).toEqual(['current', 'managed'])
  expect(transport.local).not.toHaveBeenCalled()
})

it('shows the native computer name while browsing a peer without restarting a search', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  transport.remoteId = peer.id
  const otherPeer = { ...peer, id: '706c6169-0001-8000-8000-000000000003', name: 'Office' }
  loginPeers.value = [otherPeer]
  const name = Promise.withResolvers<{ data: { app: { deviceName: string } } }>()
  const result = { data: { items: [doc], total: 1 } }
  transport.current.mockResolvedValueOnce({ data: { app } }).mockResolvedValueOnce(result)
  transport.local.mockImplementation((query: string) => query === 'query { app { deviceName deviceType } }'
    ? name.promise
    : Promise.resolve(query === appGQL ? { data: { app } } : result))
  const search = scope.run(() => useGlobalSearch(ref({ ...current, clientId: peer.id }), () => 'Local'))!
  search.domain.value = 'docs'
  search.submit('result')
  await vi.waitFor(() => expect(search.total.value).toBe(3))
  const localId = search.devices.value[1].id
  name.resolve({ data: { app: { deviceName: 'Studio Mac' } } })
  await vi.waitFor(() => expect(search.devices.value[1]).toMatchObject({
    id: localId, name: 'Studio Mac', target: 'local',
  }))
  expect(search.groups.value.map(({ device }) => device.name)).toEqual(['Current', 'Studio Mac', 'Office'])
  expect(transport.local.mock.calls.filter(([query]) => query === docsGQL)).toHaveLength(2)
  expect(transport.current.mock.calls.filter(([query]) => query === docsGQL)).toHaveLength(1)
  search.select(peer.id, false)
  search.select(otherPeer.id, false)
  expect(search.targets.value.map(({ name }) => name)).toEqual(['Studio Mac'])
})

it('uses native queries for this computer while the existing remote session remains active', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  transport.remoteId = peer.id
  loginPeers.value = [peer]
  const result = { data: { items: [doc], total: 1 } }
  transport.current.mockResolvedValueOnce({ data: { app } }).mockResolvedValueOnce(result)
  transport.local.mockImplementation((query: string) => Promise.resolve(
    query === docsGQL ? result : { data: { app: { ...app, deviceName: 'Studio Mac' } } },
  ))
  const search = scope.run(() => useGlobalSearch(ref({ ...current, clientId: peer.id }), () => 'Local'))!
  search.domain.value = 'docs'
  search.submit('result')
  await vi.waitFor(() => expect(search.total.value).toBe(2))
  expect(search.groups.value.map(({ device }) => device.target)).toEqual(['current', 'local'])
  expect(transport.remote).not.toHaveBeenCalled()
  const group = search.groups.value[1]
  const hit = group.pages[0].hits[0]
  if (hit.domain !== 'docs') throw new Error('Expected a document')
  const url = new URL(group.client!.url(hit))
  expect(url.origin).toBe('http://localhost:8080')
  const id = url.searchParams.get('id')!
  expect(id).toMatch(/^c\.706c6169-80ec-82ce-9052-221375ddf943\./)
  expect(filePathFromResourceId(key, id)).toBe(doc.path)
})

it('keeps an explicit device selection and prevents an old query replacing the new result', async () => {
  loginPeers.value = [peer]
  const { promise, resolve } = Promise.withResolvers<{ data: { images: []; imageCount: number } }>()
  transport.current.mockImplementation((document: string) => {
    if (document === appGQL) return Promise.resolve({ data: { app: { ...app, access: ['IMAGES', 'VIDEOS'] } } })
    if (document === imagesGQL) return promise
    if (document === videosGQL) return Promise.resolve({ data: { videos: [], videoCount: 2 } })
    throw new Error('Unexpected operation')
  })
  const search = scope.run(() => useGlobalSearch(ref(current), () => 'Local'))!
  search.select(peer.id, false)
  search.domain.value = 'images'
  search.submit('old')
  await vi.waitFor(() => expect(transport.current).toHaveBeenCalledWith(imagesGQL, expect.objectContaining({ query: 'old trash:false' })))
  search.domain.value = 'videos'
  search.submit('new')
  await vi.waitFor(() => expect(search.total.value).toBe(2))
  resolve({ data: { images: [], imageCount: 99 } })
  await nextTick()
  expect(search.total.value).toBe(2)
  expect(search.groups.value[0].pages[0].domain).toBe('videos')
  expect(transport.remote).not.toHaveBeenCalled()
  search.reset()
  await nextTick()
  expect(search.groups.value).toEqual([])
})


it('searches chat on the authorized device, reuses conversation names, and seals the selected destination', async () => {
  const item = { id: 'message-1', fromId: 'me', toId: '', channelId: 'group', createdAt: '2026-01-01T00:00:00Z',
    content: { __typename: 'ChatMessageContent', text: 'Launch notes', items: [] } }
  transport.current.mockResolvedValueOnce({ data: { app } })
    .mockResolvedValueOnce({ data: { chatItems: [item], chatCount: 25, peers: [], chatChannels: [{ id: 'group', name: 'Release planning' }] } })
    .mockResolvedValueOnce({ data: { chatItems: [{ ...item, id: 'message-2' }], chatCount: 25 } })
  const client = await loadSearchClient({ id: 'current', name: 'Current', target: 'current' })
  const { hits, total } = await client.page('chat', 'Launch notes', 0)
  expect(total).toBe(25)
  expect(hits[0]).toMatchObject({ domain: 'chat', item: { text: 'Launch notes', conversation: 'Release planning' } })
  const hit = hits[0]
  if (hit.domain !== 'chat') throw new Error('Expected a chat result')
  const url = new URL(hit.item.path, 'https://device.example.test')
  expect(url.pathname).toBe('/chat')
  expect(url.searchParams.get('message')).toBe('message-1')
  expect(decryptChatId(url.searchParams.get('id')!, key)).toBe('channel:group')
  const next = await client.page('chat', 'Launch notes', 24)
  expect(next.hits[0]).toMatchObject({ item: { conversation: 'Release planning' } })
  expect(transport.current.mock.calls.slice(1)).toEqual([
    [chatSearchGQL, { query: 'Launch\\ notes', offset: 0, limit: 24, names: true }],
    [chatSearchGQL, { query: 'Launch\\ notes', offset: 24, limit: 24, names: false }],
  ])
})

it('uses a logged-in peer’s route key and does not search chats over managed media access', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  const peerKey = new Uint8Array(32).fill(17)
  const peerApp = { ...app, urlToken: btoa(String.fromCharCode(...peerKey)) }
  transport.local.mockResolvedValueOnce({ data: { app: peerApp } })
    .mockResolvedValueOnce({ data: {
      chatItems: [{ id: 'peer-message', fromId: 'sender', toId: 'me', createdAt: '2026-01-01T00:00:00Z',
        content: { __typename: 'ChatMessageContent', text: 'Older peer message', items: [] } }],
      chatCount: 1, peers: [{ id: 'sender', name: 'Sender' }], chatChannels: [],
    } })
  const client = await loadSearchClient({ id: peer.id, name: peer.name, target: 'peer', peer })
  const { hits } = await client.page('chat', 'Older', 0)
  const hit = hits[0]
  if (hit.domain !== 'chat') throw new Error('Expected a chat result')
  const result = new URL(hit.item.path, 'https://device.example.test')
  const routeId = result.searchParams.get('id')!
  expect(decryptChatId(routeId, peerKey)).toBe('peer:sender')
  expect(decryptChatId(routeId, key)).not.toBe('peer:sender')
  expect(result.searchParams.get('message')).toBe('peer-message')
  expect(transport.local.mock.calls[1][3]).toEqual({ kind: 'PEER', peerId: peer.id })

  vi.stubGlobal('__IS_TAURI__', false)
  transport.authToken = 'browser-session'
  transport.remote.mockResolvedValueOnce({ data: { app: { deviceName: 'Managed', access: ['DOCS'] } } })
  const managed = await loadSearchClient({ id: 'managed', name: 'Managed', target: 'managed', online: true }, app.urlToken)
  expect(managed.canSearch('chat')).toBe(false)
  expect(await managed.page('chat', 'Older', 0)).toEqual({ hits: [], total: 0 })
  expect(transport.remote).toHaveBeenCalledTimes(1)
})
