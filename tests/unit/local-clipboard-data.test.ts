import { effectScope, reactive, ref } from 'vue'
import { PeerStatus } from '@/lib/status'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  streams: new Map<string, (value: unknown) => void>(),
  local: vi.fn(), remote: vi.fn(), save: vi.fn(), get: vi.fn(), invoke: vi.fn(),
  channels: [] as Array<{ onmessage: (value: unknown) => void }>,
}))
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class { onmessage = (_value: unknown) => {}; constructor() { mock.channels.push(this) } },
  invoke: mock.invoke,
}))
vi.mock('@/lib/api/subscription-connection', () => ({
  openSubscriptionConnection: vi.fn(),
  openNative: (callbacks: { opened(): void; message(value: unknown): void }, target: { peerId: string }) => {
    queueMicrotask(callbacks.opened)
    return {
      send(message: { id: string }) {
        const next = (payload: unknown) => callbacks.message({ type: 'next', id: message.id, payload })
        mock.streams.set(target.peerId, next)
        next({ extensions: { subscriptionReady: true } })
      },
      close() { mock.streams.delete(target.peerId) },
    }
  },
}))
vi.mock('@/lib/peer/local-peer-data', () => ({ managedPeerCapabilities: { get value() { return capabilities.value } } }))
vi.mock('@/lib/api/peer-client', () => ({ gqlFetchPeer: mock.remote }))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => mock.local }))
vi.mock('@/lib/api/query', () => ({ clipboardItemsGQL: 'history' }))
vi.mock('@/lib/api/mutation', () => ({ deleteClipboardItemsGQL: 'delete' }))
vi.mock('@/lib/prefs/core', () => ({ get: mock.get, set: mock.save }))
vi.mock('@/lib/device/login-peers', () => ({
  getLoginPeerRevision: () => 0,
  loginPeers: { get value() { return loginPeers.value } },
}))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => true }))
vi.mock('@/stores/main', () => ({ useMainStore: () => store }))

const store = reactive({ pageSize: 25, quick: '' })
const loginPeers = ref([{ id: 'a', name: 'Phone', status: PeerStatus.PAIRED }, { id: 'b', name: 'Other device', status: PeerStatus.PAIRED }])
const capabilities = ref(new Map<string, string[] | null>([['a', ['CLIPBOARD']], ['b', ['CLIPBOARD']]]))
const entry = (id: string) => ({ data: { clipboardItems: [{ id, text: id }], clipboardItemCount: 1 } })

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  store.quick = ''
  loginPeers.value = [{ id: 'a', name: 'Phone', status: PeerStatus.PAIRED }, { id: 'b', name: 'Other device', status: PeerStatus.PAIRED }]
  capabilities.value = new Map([['a', ['CLIPBOARD']], ['b', ['CLIPBOARD']]])
  mock.channels.length = 0
  mock.invoke.mockResolvedValue(1)
  mock.get.mockReturnValue({})
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', { addEventListener: vi.fn() })
})

afterEach(() => vi.unstubAllGlobals())

it('keeps each card on its own page and stops history reads when the panel closes', async () => {
  const data = await import('@/lib/peer/local-clipboard-data')
  data.startLocalClipboardData()
  await vi.waitFor(() => expect(mock.channels).toHaveLength(1))
  const { useLocalClipboard } = await import('@/views/clipboard/local-clipboard')
  const scope = effectScope()
  try {
    const local = scope.run(() => useLocalClipboard(''))!
    const phone = scope.run(() => useLocalClipboard('a'))!
    const other = scope.run(() => useLocalClipboard('b'))!
    expect(mock.local).not.toHaveBeenCalled()
    expect(mock.remote).not.toHaveBeenCalled()
    mock.local.mockResolvedValue(entry('local'))
    mock.remote.mockImplementation(async (peer, _, { offset }) => entry(peer.id + offset))
    store.quick = 'clipboard'
    await vi.waitFor(() => expect([local.items.value[0]?.id, phone.items.value[0]?.id, other.items.value[0]?.id]).toEqual(['local', 'a0', 'b0']))
    mock.local.mockClear()
    mock.remote.mockClear()
    mock.channels[0].onmessage({ peerIds: ['a'], refreshAll: true })
    expect(mock.local).not.toHaveBeenCalled()
    expect(mock.remote).not.toHaveBeenCalled()
    mock.local.mockResolvedValueOnce(entry('from-desktop-host-callback'))
    mock.channels[0].onmessage({ local: true })
    await vi.waitFor(() => expect(local.items.value[0]?.id).toBe('from-desktop-host-callback'))

    mock.remote.mockClear()
    phone.gotoPage(2)
    await vi.waitFor(() => expect(phone.items.value[0]?.id).toBe('a25'))
    expect(mock.remote.mock.calls).toEqual([[loginPeers.value[0], 'history', { offset: 25, limit: 25, query: '' }]])
    expect(other.page.value).toBe(1)
    expect(other.items.value[0]?.id).toBe('b0')
    expect(local.page.value).toBe(1)

    let stale!: (value: unknown) => void
    mock.remote.mockImplementationOnce(() => new Promise(resolve => { stale = resolve }))
    mock.streams.get('a')!({ data: { clipboardHistoryChanged: true } })
    await vi.waitFor(() => expect(stale).toBeTypeOf('function'))
    store.quick = ''
    await vi.waitFor(() => expect(mock.streams.size).toBe(0))
    stale(entry('late'))
    await Promise.resolve()
    expect(phone.items.value[0]?.id).toBe('a25')
    mock.local.mockClear()
    mock.channels[0].onmessage({ local: true })
    expect(mock.local).not.toHaveBeenCalled()
  } finally { scope.stop() }
})

it('refreshes only the affected managed peer and reports disabled and offline without leaking previous rows', async () => {
  const data = await import('@/lib/peer/local-clipboard-data')
  data.startLocalClipboardData()
  expect(mock.invoke).toHaveBeenCalledWith('native_register_peer_clipboard', { channel: mock.channels[0] })
  await Promise.resolve()
  const { useLocalClipboard } = await import('@/views/clipboard/local-clipboard')
  const scope = effectScope()
  const clipboard = scope.run(() => useLocalClipboard('a'))!
  try {
    mock.remote.mockResolvedValueOnce(entry('a'))
    store.quick = 'clipboard'
    await vi.waitFor(() => expect(clipboard.items.value[0]?.id).toBe('a'))
    mock.channels[0].onmessage({ peerIds: ['b'], refreshAll: false })
    expect(mock.remote).toHaveBeenCalledTimes(1)
    mock.remote.mockResolvedValueOnce({ errors: [{ message: 'CLIPBOARD_SYNC_DISABLED' }] })
    mock.streams.get('a')!({ data: { clipboardHistoryChanged: true } })
    await vi.waitFor(() => expect(clipboard.status.value).toBe('disabled'))
    expect(clipboard.items.value).toEqual([])
    mock.remote.mockRejectedValueOnce(new Error('Network unavailable'))
    mock.streams.get('a')!({ data: { clipboardHistoryChanged: true } })
    await vi.waitFor(() => expect(clipboard.status.value).toBe('offline'))
    expect(mock.save).not.toHaveBeenCalled()
  } finally { scope.stop() }
})

it('writes a canonical direction only for a managed peer and preserves the previous value on refusal', async () => {
  const data = await import('@/lib/peer/local-clipboard-data')
  expect(data.peerClipboardDirection('a')).toBe('RECEIVE')
  mock.get.mockReturnValue({ a: 'off', b: 'BOTH' })
  expect(data.peerClipboardDirection('a')).toBe('OFF')
  mock.save.mockRejectedValueOnce(new Error('Refused'))
  await expect(data.setPeerClipboardDirection('a', 'SEND')).rejects.toThrow('Refused')
  expect(data.peerClipboardDirection('a')).toBe('OFF')
  mock.save.mockImplementationOnce(async (_, values) => { mock.get.mockReturnValue(values) })
  await data.setPeerClipboardDirection('a', 'SEND')
  expect(data.peerClipboardDirection('a')).toBe('SEND')
  expect(mock.save).toHaveBeenLastCalledWith('clipboard_directions', { a: 'SEND', b: 'BOTH' })
  await expect(data.setPeerClipboardDirection('chat-only', 'SEND')).rejects.toThrow('no longer managed')
  loginPeers.value[0]!.status = PeerStatus.UNPAIRED
  await expect(data.setPeerClipboardDirection('a', 'BOTH')).rejects.toThrow('no longer managed')
  expect(mock.save).toHaveBeenCalledTimes(2)
})

it('deletes a row only from the selected device and reloads the same list', async () => {
  const { useLocalClipboard } = await import('@/views/clipboard/local-clipboard')
  const scope = effectScope()
  const clipboard = scope.run(() => useLocalClipboard('a'))!
  try {
    mock.remote.mockResolvedValueOnce(entry('peer-only'))
      .mockResolvedValueOnce({ data: { deleteClipboardItems: { affectedCount: 1 } } })
      .mockResolvedValueOnce({ data: { clipboardItems: [], clipboardItemCount: 0 } })
    store.quick = 'clipboard'
    await vi.waitFor(() => expect(clipboard.items.value[0]?.id).toBe('peer-only'))
    await clipboard.deleteItem(clipboard.items.value[0]!)
    expect(mock.remote.mock.calls).toEqual([
      [loginPeers.value[0], 'history', { offset: 0, limit: 25, query: '' }],
      [loginPeers.value[0], 'delete', { query: 'ids:peer-only' }],
      [loginPeers.value[0], 'history', { offset: 0, limit: 25, query: '' }],
    ])
    expect(mock.local).not.toHaveBeenCalled()
    expect(clipboard.items.value).toEqual([])
  } finally { scope.stop() }
})

it('shows only paired managed peers with confirmed clipboard capability, even when a supported peer is offline', async () => {
  const data = await import('@/lib/peer/local-clipboard-data')
  loginPeers.value.push(
    { id: 'nas', name: 'SmartBox', status: PeerStatus.PAIRED },
    { id: 'unknown', name: 'Unknown capability', status: PeerStatus.PAIRED },
  )
  capabilities.value = new Map([['a', ['CLIPBOARD']], ['b', ['CLIPBOARD']], ['nas', []], ['unknown', null]])
  expect(data.clipboardPeers.value.map(peer => peer.id)).toEqual(['a', 'b'])
  expect(data.findClipboardPeer('nas')).toBeUndefined()
  await expect(data.setPeerClipboardDirection('nas', 'BOTH')).rejects.toThrow('no longer managed')
  expect(mock.save).not.toHaveBeenCalled()
})
