import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openNative, openSubscriptionConnection } from '@/lib/api/subscription-connection'
import { installNativeReload } from '@/lib/api/native-invoke'
import { SubscriptionClient } from '@/lib/api/subscription-client'

const mock = vi.hoisted(() => ({ local: true, remote: '706c6169-8ed4-8fb1-b534-79c532096b42', invoke: vi.fn(), scope: vi.fn(), socket: { close: vi.fn() }, openSocket: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => mock.local }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mock.invoke }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: mock.scope }))
vi.mock('@/lib/api/api', () => ({ getWebSocketBaseUrl: () => 'wss://remote.example:8443' }))
vi.mock('@/lib/device/current', () => ({ getCurrentAuthToken: () => 'session' }))
vi.mock('@/lib/device/client-id', () => ({ getDesktopClientId: () => '706c6169-1ac2-825a-8c79-0951ec181d4a', getRemoteClientId: () => mock.remote }))
vi.mock('@/lib/api/file', () => ({ tokenToKey: vi.fn() }))
vi.mock('@/lib/api/time-sync', () => ({ getSyncedTimestamp: () => 0 }))
vi.mock('@/lib/api/http', () => ({ openSocket: mock.openSocket }))

function callbacks() { return { opened: vi.fn(), message: vi.fn(), dropped: vi.fn() } }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('__IS_TAURI__', true)
  mock.local = true
  mock.remote = '706c6169-8ed4-8fb1-b534-79c532096b42'
  mock.scope.mockResolvedValue('document')
  mock.openSocket.mockReturnValue(mock.socket)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })


it.each([undefined, '', 'third-peer'])('preserves browser encrypted subscription routing for proxy target %s', (peerId) => {
  vi.stubGlobal('__IS_TAURI__', false)
  mock.local = false
  const connection = openSubscriptionConnection(callbacks(), peerId)
  const chosen = peerId ?? mock.remote
  const path = chosen ? `/proxy/${chosen}/graphql` : '/graphql'
  expect(mock.openSocket).toHaveBeenCalledExactlyOnceWith(`wss://remote.example:8443${path}?cid=706c6169-1ac2-825a-8c79-0951ec181d4a`, '706c6169-8ed4-8fb1-b534-79c532096b42')
  expect(mock.invoke).not.toHaveBeenCalled()
  expect(mock.scope).not.toHaveBeenCalled()
  connection.close()
  expect(mock.socket.close).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it.each([true, false])('opens Desktop local=%s subscriptions with the window scope and explicit target', async (local) => {
  mock.local = local
  const read = deferred<string>()
  mock.invoke.mockImplementation((command: string) => command === 'native_subscription_open'
    ? Promise.resolve(7)
    : command === 'native_subscription_read' ? read.promise : Promise.resolve())
  const events = callbacks()
  const connection = openSubscriptionConnection(events)
  await vi.waitFor(() => expect(events.opened).toHaveBeenCalledTimes(1))
  expect(mock.scope).toHaveBeenCalledTimes(1)
  expect(mock.invoke).toHaveBeenCalledWith('native_subscription_open', { scope: 'document', target: local ? { kind: 'LOCAL' } : { kind: 'PEER', peerId: '706c6169-8ed4-8fb1-b534-79c532096b42' } })
  expect(mock.openSocket).not.toHaveBeenCalled()
  connection.send({ type: 'ping' })
  await vi.waitFor(() => expect(mock.invoke).toHaveBeenCalledWith('native_subscription_send', { handle: 7, message: '{"type":"ping"}' }))
  connection.close()
  connection.close()
  read.resolve('{"type":"next","id":"old"}')
  await Promise.resolve()
  expect(mock.invoke.mock.calls.filter(([command]) => command === 'native_subscription_close')).toEqual([['native_subscription_close', { handle: 7 }]])
  expect(events.message).not.toHaveBeenCalled()
  expect(events.dropped).not.toHaveBeenCalled()
})

it.each(['third-peer', ''])('rejects explicit Desktop proxy targets without network fallback: %s', (peerId) => {
  expect(() => openSubscriptionConnection(callbacks(), peerId)).toThrow('Native peer-proxy subscriptions are unsupported')
  expect(mock.invoke).not.toHaveBeenCalled()
  expect(mock.scope).not.toHaveBeenCalled()
  expect(mock.openSocket).not.toHaveBeenCalled()
})

it('rejects a missing selected remote ID without substituting the local identity', () => {
  mock.local = false
  mock.remote = ''
  expect(() => openSubscriptionConnection(callbacks())).toThrow('NATIVE_PEER_ID_MISSING')
  expect(mock.invoke).not.toHaveBeenCalled()
  expect(mock.scope).not.toHaveBeenCalled()
  expect(mock.openSocket).not.toHaveBeenCalled()
})

it('does not allocate a subscription if the connection closes during the scope handshake', async () => {
  const scope = deferred<string>()
  mock.scope.mockReturnValue(scope.promise)
  const events = callbacks()
  const connection = openSubscriptionConnection(events)
  connection.close()
  scope.resolve('document')
  await Promise.resolve()
  expect(mock.invoke).not.toHaveBeenCalled()
  expect(events.opened).not.toHaveBeenCalled()
  expect(events.dropped).not.toHaveBeenCalled()
})

it('closes only a late old handle after a replacement opens on another peer', async () => {
  mock.local = false
  const oldOpen = deferred<number>()
  const read = deferred<string>()
  let opens = 0
  mock.invoke.mockImplementation((command: string) => command === 'native_subscription_open'
    ? ++opens === 1 ? oldOpen.promise : Promise.resolve(8)
    : command === 'native_subscription_read' ? read.promise : Promise.resolve())
  const oldEvents = callbacks()
  const old = openSubscriptionConnection(oldEvents)
  await vi.waitFor(() => expect(opens).toBe(1))
  old.close()
  mock.remote = '706c6169-a60b-8d45-b5e2-8d95a2b44a95'
  const newEvents = callbacks()
  const current = openSubscriptionConnection(newEvents)
  await vi.waitFor(() => expect(newEvents.opened).toHaveBeenCalledTimes(1))
  oldOpen.resolve(7)
  await vi.waitFor(() => expect(mock.invoke).toHaveBeenCalledWith('native_subscription_close', { handle: 7 }))
  expect(mock.invoke.mock.calls.filter(([command]) => command === 'native_subscription_open')).toEqual([
    ['native_subscription_open', { scope: 'document', target: { kind: 'PEER', peerId: '706c6169-8ed4-8fb1-b534-79c532096b42' } }],
    ['native_subscription_open', { scope: 'document', target: { kind: 'PEER', peerId: '706c6169-a60b-8d45-b5e2-8d95a2b44a95' } }],
  ])
  expect(mock.invoke).not.toHaveBeenCalledWith('native_subscription_close', { handle: 8 })
  expect(oldEvents.opened).not.toHaveBeenCalled()
  expect(oldEvents.message).not.toHaveBeenCalled()
  expect(oldEvents.dropped).not.toHaveBeenCalled()
  current.close()
  read.resolve('{}')
  await Promise.resolve()
  expect(newEvents.message).not.toHaveBeenCalled()
})

it('reports an IPC open failure without attempting a WebSocket fallback', async () => {
  mock.local = false
  mock.invoke.mockRejectedValue(new Error('UNAUTHORIZED'))
  const events = callbacks()
  openSubscriptionConnection(events)
  await vi.waitFor(() => expect(events.dropped).toHaveBeenCalledExactlyOnceWith(new Error('UNAUTHORIZED')))
  expect(events.opened).not.toHaveBeenCalled()
  expect(mock.openSocket).not.toHaveBeenCalled()
})

it('reports a scope failure without opening a subscription or a network connection', async () => {
  mock.scope.mockRejectedValue(new Error('view_unavailable'))
  const events = callbacks()
  openSubscriptionConnection(events)
  await vi.waitFor(() => expect(events.dropped).toHaveBeenCalledExactlyOnceWith(new Error('view_unavailable')))
  expect(events.opened).not.toHaveBeenCalled()
  expect(mock.invoke).not.toHaveBeenCalled()
  expect(mock.openSocket).not.toHaveBeenCalled()
})

it('keeps an explicitly local discovery client on this computer while a remote peer is selected', async () => {
  mock.local = false
  const read = deferred<string>()
  mock.invoke.mockImplementation((command: string) => command === 'native_subscription_open'
    ? Promise.resolve(7)
    : command === 'native_subscription_read' ? read.promise : Promise.resolve())
  const client = new SubscriptionClient(openNative)
  const connected = vi.fn()
  client.onConnectionChange(connected)
  client.start()
  await vi.waitFor(() => expect(connected).toHaveBeenCalledExactlyOnceWith(true))
  expect(mock.invoke).toHaveBeenCalledWith('native_subscription_open', { scope: 'document', target: { kind: 'LOCAL' } })
  expect(mock.openSocket).not.toHaveBeenCalled()
  client.stop()
  read.resolve('{}')
  await Promise.resolve()
  expect(mock.invoke).toHaveBeenCalledWith('native_subscription_close', { handle: 7 })
})

it('closes the active reader before a full document reload without reporting a dropped connection', async () => {
  const window = Object.assign(new EventTarget(), { location: { reload: vi.fn() } })
  vi.stubGlobal('window', window)
  installNativeReload()
  let rejectRead!: (error: Error) => void
  mock.invoke.mockImplementation(command => {
    if (command === 'native_subscription_open') return Promise.resolve(7)
    if (command === 'native_subscription_read') return new Promise((_, reject) => { rejectRead = reject })
    if (command === 'native_subscription_close') rejectRead(new Error('Subscription session closed'))
    return Promise.resolve()
  })
  const events = callbacks()
  openSubscriptionConnection(events)
  await vi.waitFor(() => expect(mock.invoke).toHaveBeenCalledWith('native_subscription_read', { handle: 7 }))
  window.dispatchEvent(new Event('native-reload'))
  expect(mock.invoke).toHaveBeenCalledWith('native_subscription_close', { handle: 7 })
  await vi.waitFor(() => expect(window.location.reload).toHaveBeenCalledTimes(1))
  expect(events.dropped).not.toHaveBeenCalled()
})

it('waits for this operation to attach even when the connection is already open', async () => {
  let transport!: Parameters<typeof openSubscriptionConnection>[0]
  const send = vi.fn()
  const client = new SubscriptionClient(current => {
    transport = current
    return { send, close: vi.fn() }
  })
  client.setOperations([{ field: 'actionFinished', document: 'subscription { actionFinished { confirmationId success } }', access: [] }])
  client.start()
  transport.opened()
  const unsubscribe = client.subscribe('actionFinished', vi.fn())
  const ready = vi.fn()
  const attached = client.waitForField('actionFinished', 5000).then(ready)
  await Promise.resolve()
  expect(ready).not.toHaveBeenCalled()
  const { id } = send.mock.calls[0][0]
  transport.message({ type: 'next', id, payload: { extensions: { subscriptionReady: true } } })
  await attached
  expect(ready).toHaveBeenCalledWith(true)
  unsubscribe()
  client.stop()
})
