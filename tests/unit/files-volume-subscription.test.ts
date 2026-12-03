import { KeepAlive, h, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { SubscriptionCallbacks } from '@/lib/api/subscription-connection'
import { clientTemplate, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const io = vi.hoisted(() => ({ fetch: vi.fn(), fetchDisks: vi.fn(), open: vi.fn() }))
const app = ref<{ capabilities: string[] }>({ capabilities: [] })
vi.mock('@/lib/api/subscription-connection', () => ({ openSubscriptionConnection: io.open }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: io.fetchDisks }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/api/query', () => ({ initQuery: io.fetch, favoriteFoldersGQL: '', disksGQL: 'query { disks { id model } }' }))
vi.mock('@/plugins/router', () => ({ default: { currentRoute: ref({ path: '/files', fullPath: '/files', query: {} }) }, replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/files', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/hooks/files')>(),
  useFavoriteFolders: () => ({ favoriteFolders: ref([]) }),
  useSearch: () => ({ parseQ: vi.fn() }),
}))
vi.mock('@/lib/api/mutation', () => ({ initMutation: () => ({ onDone: vi.fn() }), removeFavoriteFolderGQL: '', setFavoriteFolderAliasGQL: '', setMountAliasGQL: '' }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/components/storage/DiskManagerModal.vue', () => ({ default: {} }))
vi.mock('@/components/storage/VolumeCard.vue', () => ({ default: { setup(_: unknown, { slots }: any) { return () => h('article', slots.actions?.()) } } }))

import { useMounts } from '@/hooks/files'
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
  let refreshDisks: (() => void) | undefined
  const Detail = { setup() {
    const { mounts, refreshDisks: refresh } = useMounts()
    refreshDisks = refresh
    return () => h('div', { 'data-mount-count': mounts.value.length })
  } }
  const Files = { setup: () => () => h('main', [h(FilesSidebar), showDetails.value ? h(Detail) : null]) }
  const view = renderView({ setup: () => () => h(KeepAlive, null, { default: () => active.value ? h(Files) : h('div') }) }, {}, {
    LeftSidebar: { setup(_: unknown, { slots }: any) { return () => h('aside', slots.body?.()) } },
    SidebarListItem: { render: () => null },
    VIconButton: { setup(_: unknown, { attrs }: any) { return () => h('button', attrs) } },
    VDropdownMenu: { render: () => null },
  })
  const first = connections[0]
  const volume = { id: 'bookmark:folder', mountPoint: '/grants/documents', name: 'Documents', displayName: 'Archive', driveType: 'INTERNAL_STORAGE', totalBytes: 0 }
  const title = () => nodes(view.root).find(node => node.props.id === 'volume-/grants/documents')?.props['aria-label']
  const subscriptions = (connection: typeof first) => connection.send.mock.calls.map(([message]) => message).filter(message => message.type === 'subscribe')
  const push = (connection: typeof first, id: string, mounts: unknown[]) => connection.callbacks.message({ id, type: 'next', payload: { data: { mountsChanged: mounts } } })
  try {
    first.callbacks.opened()
    expect(subscriptions(first)).toHaveLength(1)
    const initial = subscriptions(first)[0]
    expect(initial.payload.query).toContain('mountsChanged')
    expect(initial.payload.query).toContain('displayName')
    push(first, initial.id, [volume])
    await flush()
    expect(title()).toBe('actions: Archive')
    showDetails.value = true
    await flush()
    expect(nodes(view.root).find(node => 'data-mount-count' in node.props)?.props['data-mount-count']).toBe(1)
    expect(subscriptions(first)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(io.fetch).not.toHaveBeenCalled()

    push(first, initial.id, [{ ...volume, displayName: 'Renamed' }])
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
    push(first, returning.id, [{ ...volume, displayName: 'Returned' }])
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
    push(switched, subscriptions(switched)[0].id, [{ ...volume, displayName: 'Other device' }])
    await flush()
    expect(title()).toBe('actions: Other device')
    expect(io.fetchDisks).not.toHaveBeenCalled()

    const storage = { ...volume, displayName: '', diskId: 'disk:usb', name: 'usb', driveType: 'USB_STORAGE' }
    io.fetchDisks.mockResolvedValue({ data: { disks: [{ id: 'disk:usb', model: 'Example USB' }] } })
    app.value.capabilities = ['DISK_MANAGER']
    push(switched, subscriptions(switched)[0].id, [storage])
    await flush()
    expect(title()).toBe('actions: Example USB')
    expect(io.fetchDisks).toHaveBeenCalledTimes(1)
    expect(initial.payload.query).not.toContain('diskModel')
    push(switched, subscriptions(switched)[0].id, [{ ...storage, displayName: 'User name' }])
    await flush()
    expect(title()).toBe('actions: User name')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(io.fetchDisks).toHaveBeenCalledTimes(1)
    refreshDisks!()
    await flush()
    expect(io.fetchDisks).toHaveBeenCalledTimes(2)
    expect(subscriptions(switched)).toHaveLength(1)

    let reply!: (result: unknown) => void
    io.fetchDisks.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
    push(switched, subscriptions(switched)[0].id, [{ ...storage, diskId: 'disk:late' }])
    await flush()
    expect(io.fetchDisks).toHaveBeenCalledTimes(3)
    active.value = false
    await flush()
    reply({ data: { disks: [{ id: 'disk:late', model: 'Late reply' }] } })
    await flush()
    active.value = true
    await flush()
    push(switched, subscriptions(switched).at(-1)!.id, [storage])
    await flush()
    expect(io.fetchDisks).toHaveBeenCalledTimes(4)
    expect(title()).toBe('actions: Example USB')
  } finally { view.unmount() }
})
