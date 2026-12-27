import { KeepAlive, h, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { SubscriptionCallbacks } from '@/lib/api/subscription-connection'
import { clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const io = vi.hoisted(() => ({ fetch: vi.fn(), open: vi.fn() }))
vi.mock('@/lib/api/subscription-connection', () => ({ openSubscriptionConnection: io.open }))
vi.mock('@/lib/prefs/appearance', () => ({ get: () => 'en-US' }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: io.fetch }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/api/query', () => ({ initQuery: io.fetch, disksGQL: 'query { disks { id model } }', favoriteFoldersGQL: '', trashedFileCountGQL: 'count' }))
vi.mock('@/plugins/router', () => ({ default: { currentRoute: ref({ path: '/files', fullPath: '/files', query: {} }) }, replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({ capabilities: ['DISK_MANAGER'], access: ['FILES'] }) }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/files', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/hooks/files')>(),
  useFavoriteFolders: () => ({ favoriteFolders: ref([]) }),
  useSearch: () => ({ parseQ: vi.fn() }),
}))
vi.mock('@/lib/api/mutation', () => ({ initMutation: () => ({ onDone: vi.fn() }), deleteShareGQL: '', removeFavoriteFolderGQL: '', setFavoriteFolderAliasGQL: '', setVolumeNameGQL: '' }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/components/storage/DiskManagerModal.vue', () => ({ default: {} }))
vi.mock('@/components/storage/VolumeCard.vue', () => ({ default: { setup(_: unknown, { slots }: any) { return () => h('article', slots.actions?.()) } } }))

import { useVolumes } from '@/hooks/files'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { subscriptionOperations } from '@/lib/api/subscription-operations'
import SidebarListItem from '@/components/SidebarListItem.vue'
import ShareLinks from '@/views/files/ShareLinks.vue'
import FilesSidebar from '@/views/files/FilesSidebar.vue'

clientTemplate(SidebarListItem, 'src/components/SidebarListItem.vue')
clientTemplate(ShareLinks, 'src/views/files/ShareLinks.vue')
clientTemplate(FilesSidebar, 'src/views/files/FilesSidebar.vue')

afterEach(() => { graphqlSubscriptions.stop(); vi.useRealTimers(); vi.clearAllMocks() })

function mountFiles() {
  vi.useFakeTimers()
  io.fetch.mockReturnValue({ refetch: vi.fn() })
  const connections: { callbacks: SubscriptionCallbacks; send: ReturnType<typeof vi.fn> }[] = []
  io.open.mockImplementation((callbacks: SubscriptionCallbacks) => {
    const send = vi.fn()
    connections.push({ callbacks, send })
    return { send, close: vi.fn() }
  })
  graphqlSubscriptions.setOperations(subscriptionOperations)
  graphqlSubscriptions.start()
  const active = ref(true)
  const showDetails = ref(false)
  const Detail = { setup() { const { storageVolumes } = useVolumes(); return () => h('div', { 'data-volume-count': storageVolumes.value.length }) } }
  const Files = { setup: () => () => h('main', [h(FilesSidebar), showDetails.value ? h(Detail) : null]) }
  const view = renderView({ setup: () => () => h(KeepAlive, null, { default: () => active.value ? h(Files) : h('div') }) }, {}, {
    LeftSidebar: { setup(_: unknown, { slots }: any) { return () => h('aside', slots.body?.()) } },
    SidebarListItem, DeleteConfirmPopup: () => null,
    VIconButton: { setup(_: unknown, { attrs }: any) { return () => h('button', attrs) } },
    VDropdownMenu: { render: () => null },
  })
  const subscriptions = (connection: typeof connections[number], field: string) => connection.send.mock.calls.map(([message]) => message).filter(message => message.type === 'subscribe' && message.payload.query.includes(field))
  return { connections, active, showDetails, view, subscriptions }
}

it('renders Core snapshots in Files and shares one operation while the page is active', async () => {
  const { connections, active, showDetails, view, subscriptions: operations } = mountFiles()
  const subscriptions = (connection: typeof connections[number]) => operations(connection, 'volumeChanged')
  const first = connections[0]
  const volume = { id: 'bookmark:folder', mountPoint: '/grants/documents', name: 'Archive', driveType: 'INTERNAL_STORAGE', totalBytes: 0 }
  const title = () => nodes(view.root).find(node => node.props.id === 'volume-/grants/documents')?.props['aria-label']
  const push = (connection: typeof first, id: string, storageVolumes: unknown[]) => connection.callbacks.message({ id, type: 'next', payload: { data: { volumeChanged: storageVolumes } } })
  try {
    first.callbacks.opened()
    expect(subscriptions(first)).toHaveLength(1)
    const initial = subscriptions(first)[0]
    expect(initial.payload.query).toContain('volumeChanged')
    expect(initial.payload.query).toContain('name')
    expect(initial.payload.query).not.toMatch(/\b(displayName|alias|label)\b/)
    push(first, initial.id, [volume])
    await flush()
    expect(title()).toBe('actions: Archive')
    showDetails.value = true
    await flush()
    expect(nodes(view.root).find(node => 'data-volume-count' in node.props)?.props['data-volume-count']).toBe(1)
    expect(subscriptions(first)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(io.fetch).not.toHaveBeenCalled()

    push(first, initial.id, [{ ...volume, name: 'Renamed' }])
    await flush()
    expect(title()).toBe('actions: Renamed')
    active.value = false
    await flush()
    expect(first.send).toHaveBeenCalledWith({ id: initial.id, type: 'complete' })
    active.value = true
    await flush()
    const returning = subscriptions(first)[1]
    expect(returning.id).not.toBe(initial.id)
    push(first, initial.id, [volume])
    await flush()
    expect(title()).toBeUndefined()
    push(first, returning.id, [{ ...volume, name: 'Returned' }])
    await flush()
    expect(title()).toBe('actions: Returned')

    first.callbacks.dropped(new Error('fixture disconnected'))
    await vi.advanceTimersByTimeAsync(1000)
    const reconnected = connections[1]
    reconnected.callbacks.opened()
    expect(subscriptions(reconnected)).toHaveLength(1)
    push(reconnected, subscriptions(reconnected)[0].id, [])
    push(first, returning.id, [volume])
    await flush()
    expect(title()).toBeUndefined()
    expect(io.fetch).not.toHaveBeenCalled()

    const connectedId = subscriptions(reconnected)[0].id
    push(reconnected, connectedId, [volume])
    await flush()
    expect(title()).toBe('actions: Archive')
    graphqlSubscriptions.stop()
    await flush()
    expect(title()).toBeUndefined()
    graphqlSubscriptions.start()
    const switched = connections[2]
    switched.callbacks.opened()
    push(reconnected, connectedId, [volume])
    await flush()
    expect(title()).toBeUndefined()
    push(switched, subscriptions(switched)[0].id, [{ ...volume, name: 'Other device' }])
    await flush()
    expect(title()).toBe('actions: Other device')
  } finally { view.unmount() }
})

it('shows the trash total only on Trash and refreshes from active file task snapshots', async () => {
  const { connections, active, view, subscriptions } = mountFiles()
  const first = connections[0]
  const counts = () => nodes(view.root).filter(node => node.props.class === 'count').map(content)
  const tasks = (connection = first) => subscriptions(connection, 'fileTasksChanged').at(-1)?.id
  const push = (rows: unknown[], connection = first, id = tasks(connection)) =>
    connection.callbacks.message({ id: id ?? 'missing', type: 'next', payload: { data: { fileTasksChanged: rows } } })
  const trashed = { id: 'a', type: 'TRASH', status: 'DONE' }
  try {
    first.callbacks.opened()
    expect(counts()).toEqual([])
    io.fetch.mockResolvedValueOnce({ data: { trashedFileCount: 1234 } })
    push([])
    await flush()
    expect(counts()).toEqual([(1234).toLocaleString()])
    expect(nodes(view.root).filter(node => node.tag === 'li').map(content)).toEqual(['recents', 'trash' + (1234).toLocaleString()])
    expect(io.fetch).toHaveBeenCalledWith('count', undefined, { fresh: true })
    push([{ ...trashed, status: 'RUNNING' }, { ...trashed, type: 'COPY' }])
    await vi.advanceTimersByTimeAsync(10000)
    expect(io.fetch).toHaveBeenCalledTimes(1)
    io.fetch.mockResolvedValueOnce({ data: { trashedFileCount: 0 } })
    push([trashed])
    push([trashed])
    await flush()
    expect(counts()).toEqual(['0'])
    expect(io.fetch).toHaveBeenCalledTimes(2)
    io.fetch.mockResolvedValueOnce({ errors: [{ message: 'Unavailable' }] })
    push([{ id: 'b', type: 'RESTORE', status: 'ERROR', completedPaths: ['fixture'] }])
    await flush()
    expect(counts()).toEqual([])
    let resolve!: (value: unknown) => void
    io.fetch.mockReturnValueOnce(new Promise(done => { resolve = done }))
    push([{ id: 'c', type: 'DELETE', status: 'DONE' }])
    const old = tasks()
    active.value = false
    await flush()
    push([], first, old)
    expect(io.fetch).toHaveBeenCalledTimes(4)
    active.value = true
    await flush()
    io.fetch.mockResolvedValueOnce({ data: { trashedFileCount: 3 } })
    push([])
    await flush()
    resolve({ data: { trashedFileCount: 99 } })
    await flush()
    expect(counts()).toEqual(['3'])
    first.callbacks.dropped(new Error('disconnected'))
    await flush()
    expect(counts()).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    const next = connections[1]
    next.callbacks.opened()
    next.callbacks.message({ id: tasks(next), type: 'next', payload: { extensions: { subscriptionReady: true } } })
    io.fetch.mockResolvedValueOnce({ data: { trashedFileCount: 5 } })
    push([], next)
    await flush()
    expect(counts()).toEqual(['5'])
    expect(io.fetch).toHaveBeenCalledTimes(6)
  } finally { view.unmount() }
})

it('receives only active share snapshots, expires labels locally and ignores stale streams', async () => {
  const { connections, active, view, subscriptions } = mountFiles()
  const first = connections[0]
  const requests = (connection = first) => subscriptions(connection, 'sharesChanged')
  const push = (connection: typeof first, id: string, name: string) => connection.callbacks.message({
    id, type: 'next', payload: { data: { sharesChanged: [
      { id: 'photos', name, expiresAt: new Date(Date.now() + 1000).toISOString() },
      { id: 'reports', name: 'Reports', expiresAt: null },
    ] } },
  })
  const body = () => content(view.root)
  try {
    first.callbacks.opened()
    expect(requests()).toHaveLength(1)
    const initial = requests()[0]
    expect(initial.payload.query).toBe('subscription { sharesChanged { id name expiresAt } }')
    push(first, initial.id, 'Photos')
    await flush()
    expect(body()).toContain('Photos')
    expect(body()).toContain('share_expires_on')
    expect(body()).toContain('share_expiry_never')
    await vi.advanceTimersByTimeAsync(1000)
    expect(body()).toContain('share_expired')
    push(first, initial.id, 'Album')
    await flush()
    expect(body()).toContain('Album')
    expect(body()).not.toContain('Photos')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(requests()).toHaveLength(1)
    expect(io.fetch).not.toHaveBeenCalled()
    active.value = false
    await flush()
    expect(first.send).toHaveBeenCalledWith({ id: initial.id, type: 'complete' })
    active.value = true
    await flush()
    expect(requests()).toHaveLength(2)
    push(first, initial.id, 'Stale')
    await flush()
    expect(body()).not.toContain('Stale')
    expect(body()).not.toContain('Album')
    push(first, requests()[1].id, 'Returned')
    await flush()
    expect(body()).toContain('Returned')
    first.callbacks.dropped(new Error('fixture disconnected'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(body()).not.toContain('Returned')
    const second = connections[1]
    second.callbacks.opened()
    expect(requests(second)).toHaveLength(1)
    push(second, requests(second)[0].id, 'Reconnected')
    push(first, requests()[1].id, 'Stale')
    await flush()
    expect(body()).toContain('Reconnected')
    expect(body()).not.toContain('Stale')
    expect(io.fetch).not.toHaveBeenCalled()
  } finally { view.unmount() }
})
