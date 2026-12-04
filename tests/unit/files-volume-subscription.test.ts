import { KeepAlive, h, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { SubscriptionCallbacks } from '@/lib/api/subscription-connection'
import { clientTemplate, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const io = vi.hoisted(() => ({ fetch: vi.fn(), open: vi.fn() }))
vi.mock('@/lib/api/subscription-connection', () => ({ openSubscriptionConnection: io.open }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: io.fetch }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/api/query', () => ({ initQuery: io.fetch, disksGQL: 'query { disks { id model } }', favoriteFoldersGQL: '' }))
vi.mock('@/plugins/router', () => ({ default: { currentRoute: ref({ path: '/files', fullPath: '/files', query: {} }) }, replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({ capabilities: ['DISK_MANAGER'] }) }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/files', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/hooks/files')>(),
  useFavoriteFolders: () => ({ favoriteFolders: ref([]) }),
  useSearch: () => ({ parseQ: vi.fn() }),
}))
vi.mock('@/lib/api/mutation', () => ({ initMutation: () => ({ onDone: vi.fn() }), removeFavoriteFolderGQL: '', setFavoriteFolderAliasGQL: '', setVolumeNameGQL: '' }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/components/storage/DiskManagerModal.vue', () => ({ default: {} }))
vi.mock('@/components/storage/VolumeCard.vue', () => ({ default: { setup(_: unknown, { slots }: any) { return () => h('article', slots.actions?.()) } } }))

import { useVolumes } from '@/hooks/files'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { subscriptionOperations } from '@/lib/api/subscription-operations'
import FilesSidebar from '@/views/files/FilesSidebar.vue'

clientTemplate(FilesSidebar, 'src/views/files/FilesSidebar.vue')

afterEach(() => { graphqlSubscriptions.stop(); vi.useRealTimers(); vi.clearAllMocks() })

it('renders Core snapshots in Files and shares one operation while the page is active', async () => {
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
    SidebarListItem: { render: () => null },
    VIconButton: { setup(_: unknown, { attrs }: any) { return () => h('button', attrs) } },
    VDropdownMenu: { render: () => null },
  })
  const first = connections[0]
  const volume = { id: 'bookmark:folder', mountPoint: '/grants/documents', name: 'Archive', driveType: 'INTERNAL_STORAGE', totalBytes: 0 }
  const title = () => nodes(view.root).find(node => node.props.id === 'volume-/grants/documents')?.props['aria-label']
  const subscriptions = (connection: typeof first) => connection.send.mock.calls.map(([message]) => message).filter(message => message.type === 'subscribe')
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
