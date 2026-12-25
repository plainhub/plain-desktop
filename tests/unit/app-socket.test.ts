import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  native: vi.fn(),
  mounted: [] as Array<() => void>,
  unmounted: [] as Array<() => void>,
  listeners: new Map<string, (value: any) => void | Promise<unknown>>(),
  nativeEvents: new Map<string, (event: any) => void>(),
  route: { name: 'home' },
  emit: vi.fn(),
  changeColor: vi.fn(),
  getCurrentMode: vi.fn(),
  addMediaListener: vi.fn(),
  localMode: false,
  pairingActive: vi.fn(),
  showDesktopNotification: vi.fn(),
  getAllWindows: vi.fn(),
  currentLabel: 'main',
  requestUserAttention: vi.fn(),
}))
vi.mock('vue', async original => ({
  ...await original<typeof import('vue')>(),
  onMounted: (fn: () => void) => mock.mounted.push(fn),
  onUnmounted: (fn: () => void) => mock.unmounted.push(fn),
}))
vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  mock.route = reactive(mock.route)
  return { useRoute: () => mock.route }
})
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (value: string) => value }) }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {
  subscribe: (name: string, handler: (value: any) => void | Promise<unknown>) => { mock.listeners.set(name, handler); return () => mock.listeners.delete(name) },
  onConnectionChange: (handler: (value: boolean | null) => void) => { mock.listeners.set('connection', handler); return () => mock.listeners.delete('connection') },
} }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: mock.emit, on: vi.fn() } }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/api', () => ({ getUrlToken: () => 'fixture', setLocalServerPort: vi.fn(), setLocalServerHttpsPort: vi.fn() }))
vi.mock('@/lib/api/native-client', () => ({ nativeGraphql: mock.native }))
vi.mock('@/lib/api/gql-client', () => ({ nativeGqlFetch: vi.fn() }))
import { hardwareCandidates } from '@/views/home/hardware-sharing'
import { preloadLoginPeers } from '@/lib/device/login-peers'
vi.mock('@/lib/theme', () => ({ changeColor: mock.changeColor, getCurrentMode: mock.getCurrentMode }))
vi.mock('@/lib/api/file', () => ({ tokenToKey: () => new Uint8Array(32) }))
vi.mock('@/lib/prefs/core', () => ({ preload: vi.fn() }))
vi.mock('@/lib/prefs/appearance', () => ({ apply: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => mock.localMode }))
vi.mock('@/lib/device/pairing', () => ({ isPairingActive: mock.pairingActive }))
vi.mock('@/lib/desktop-notification', () => ({ showDesktopNotification: mock.showDesktopNotification }))
vi.mock('@tauri-apps/api/window', () => ({
  getAllWindows: mock.getAllWindows,
  getCurrentWindow: () => ({ label: mock.currentLabel, requestUserAttention: mock.requestUserAttention }),
  UserAttentionType: { Informational: 2 },
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: async (name: string, handler: (event: any) => void) => {
  mock.nativeEvents.set(name, handler)
  return () => { mock.nativeEvents.delete(name) }
} }))
vi.mock('@/lib/api/local-server', () => ({ readLocalServer: async () => ({ httpPort: 8080, httpsPort: 8443 }) }))
vi.mock('@/lib/api/native-invoke', () => ({ invoke: async () => 1, Channel: class {} }))

import { useAppSocket } from '../../src/hooks/app-socket'
import { peerCacher } from '@/lib/chat/peer-cacher'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { subscriptionOperations } from '@/lib/api/subscription-operations'
import type { SubscriptionCallbacks } from '@/lib/api/subscription-connection'

beforeEach(() => {
  mock.route.name = 'home'
  mock.mounted.length = 0
  mock.unmounted.length = 0
  mock.listeners.clear()
  mock.nativeEvents.clear()
  peerCacher.setCurrentTransports({ active: [] })
  mock.emit.mockClear()
  mock.changeColor.mockClear()
  mock.getCurrentMode.mockReturnValue('OFF')
  mock.addMediaListener.mockClear()
  mock.localMode = false
  mock.pairingActive.mockReset()
  mock.showDesktopNotification.mockReset().mockResolvedValue(true)
  mock.requestUserAttention.mockReset()
  mock.getAllWindows.mockReset()
  mock.currentLabel = 'main'
  vi.useFakeTimers()
  vi.stubGlobal('document', { title: '' })
  vi.stubGlobal('window', { matchMedia: () => ({ addEventListener: mock.addMediaListener }) })
  vi.stubGlobal('__IS_TAURI__', false)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('only shows a disconnect after the current session has established a connection', () => {
  const state = useAppSocket()
  mock.mounted.forEach(fn => fn())
  const connection = mock.listeners.get('connection')!
  connection(false)
  expect(state.showDisconnectBanner.value).toBe(false)
  connection(true)
  connection(false)
  expect(state.showDisconnectBanner.value).toBe(true)
  connection(false)
  expect(state.showDisconnectBanner.value).toBe(true)
  mock.route.name = 'login'
  expect(state.showDisconnectBanner.value).toBe(false)
  connection(null)
  mock.route.name = 'home'
  connection(false)
  expect(state.showDisconnectBanner.value).toBe(false)
  connection(true)
  connection(false)
  expect(state.showDisconnectBanner.value).toBe(true)
  connection(true)
  expect(state.showDisconnectBanner.value).toBe(false)
  mock.unmounted.forEach(fn => fn())
  expect(mock.listeners.size).toBe(0)
})

it('subscribes to actionFinished on entry and keeps the same operation across media routes', async () => {
  const { SubscriptionClient } = await vi.importActual<typeof import('@/lib/api/subscription-client')>('@/lib/api/subscription-client')
  const send = vi.fn()
  let socket!: SubscriptionCallbacks
  const client = new SubscriptionClient(callbacks => {
    socket = callbacks
    return { send, close: vi.fn() }
  })
  const subscribe = vi.spyOn(graphqlSubscriptions, 'subscribe').mockImplementation(client.subscribe.bind(client))
  try {
    mock.route.name = 'images'
    useAppSocket()
    mock.mounted.forEach(fn => fn())
    client.setOperations(subscriptionOperations.filter(op => op.field === 'actionFinished'))
    client.start()
    socket.opened()
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'subscribe',
      payload: { query: expect.stringContaining('actionFinished') },
    }))
    const id = send.mock.calls[0][0].id
    mock.route.name = 'videos'
    await vi.advanceTimersByTimeAsync(180_000)
    const result = { confirmationId: 'delete', success: true }
    socket.message({ id, type: 'next', payload: { data: { actionFinished: result } } })
    expect(mock.emit).toHaveBeenCalledWith('media_action_finished', result)
    expect(send).toHaveBeenCalledTimes(1)
    mock.unmounted.forEach(fn => fn())
    expect(send).toHaveBeenLastCalledWith({ type: 'complete', id })
  } finally {
    client.stop()
    subscribe.mockRestore()
  }
})

it('projects authenticated pairing subscriptions to the existing UI handlers', () => {
  useAppSocket()
  mock.mounted.forEach(fn => fn())
  mock.listeners.get('pairingCompleted')!({ deviceId: 'peer', deviceName: 'Peer', ip: 'host' })
  expect(mock.emit).toHaveBeenCalledWith('PAIRING_COMPLETED', { deviceId: 'peer', deviceName: 'Peer', ip: 'host', error: '' })
  mock.listeners.get('pairingFailed')!({ deviceId: 'peer', deviceName: 'Peer', error: 'FAILED' })
  expect(mock.emit).toHaveBeenCalledWith('PAIRING_FAILED', { deviceId: 'peer', deviceName: 'Peer', error: 'FAILED' })
})

it('follows system theme changes only in the stored device-theme mode', () => {
  useAppSocket()
  mock.mounted.forEach(fn => fn())
  const [[event, update]] = mock.addMediaListener.mock.calls
  expect(event).toBe('change')
  mock.changeColor.mockClear()

  update()
  mock.getCurrentMode.mockReturnValue('ON')
  update()
  expect(mock.changeColor).not.toHaveBeenCalled()

  mock.getCurrentMode.mockReturnValue('USE_DEVICE_THEME')
  update()
  expect(mock.changeColor).toHaveBeenCalledOnce()
})


const pairingRequest = {
  fromId: 'peer-1',
  fromName: 'Synthetic Device',
  fromIp: '192.0.2.1',
  verificationCode: '12345678',
  identityChanged: false,
  deviceType: 'PHONE',
}

function desktopPairing(windows: Record<string, boolean | 'minimized'>) {
  vi.stubGlobal('__IS_TAURI__', true)
  mock.localMode = true
  mock.getAllWindows.mockResolvedValue(Object.entries(windows).map(([label, focused]) => ({
    label, isFocused: async () => focused !== false, isMinimized: async () => focused === 'minimized',
  })))
  useAppSocket()
  mock.mounted.forEach(fn => fn())
  return async () => {
    await mock.listeners.get('pairingRequested')!(pairingRequest)
  }
}

it('notifies once for an incoming pairing while Desktop is in the background without exposing request details', async () => {
  const receive = desktopPairing({ main: false, 'window-2': false })
  await receive()
  await receive()
  expect(mock.emit).toHaveBeenCalledWith('PAIRING_REQUESTED', pairingRequest)
  expect(mock.showDesktopNotification).toHaveBeenCalledExactlyOnceWith({ title: 'pair_request' }, false)
  expect(mock.requestUserAttention).not.toHaveBeenCalled()
  await mock.listeners.get('pairingCanceled')!({ deviceId: pairingRequest.fromId })
  await receive()
  expect(mock.showDesktopNotification).toHaveBeenCalledTimes(2)
})

it('does not send a notification if another desktop window is focused', async () => {
  const receive = desktopPairing({ main: false, 'window-2': true })
  await receive()
  expect(mock.emit).toHaveBeenCalledWith('PAIRING_REQUESTED', pairingRequest)
  expect(mock.showDesktopNotification).not.toHaveBeenCalled()
})

it('lets only one background window notify and does not change outgoing pairing', async () => {
  const receive = desktopPairing({ main: false, 'window-2': false })
  mock.currentLabel = 'window-2'
  await receive()
  expect(mock.showDesktopNotification).not.toHaveBeenCalled()
  mock.currentLabel = 'main'
  mock.pairingActive.mockReturnValue(true)
  mock.emit.mockClear()
  await receive()
  expect(mock.emit).not.toHaveBeenCalledWith('PAIRING_REQUESTED', pairingRequest)
  expect(mock.showDesktopNotification).not.toHaveBeenCalled()
})

it('keeps browser pairing in-app', async () => {
  useAppSocket()
  mock.mounted.forEach(fn => fn())
  await mock.listeners.get('pairingRequested')!(pairingRequest)
  expect(mock.emit).toHaveBeenCalledWith('PAIRING_REQUESTED', pairingRequest)
  expect(mock.getAllWindows).not.toHaveBeenCalled()
  expect(mock.showDesktopNotification).not.toHaveBeenCalled()
})


it('can notify from the remaining desktop window when it is minimized', async () => {
  const receive = desktopPairing({ 'window-2': 'minimized' })
  mock.currentLabel = 'window-2'
  await receive()
  expect(mock.showDesktopNotification).toHaveBeenCalledOnce()
})


it('requests brief window attention only once if the background notification is unavailable', async () => {
  mock.showDesktopNotification.mockResolvedValue(false)
  const receive = desktopPairing({ main: false })
  await receive()
  await receive()
  expect(mock.requestUserAttention).toHaveBeenCalledExactlyOnceWith(2)
})

it('still requests brief window attention if submitting a notification fails', async () => {
  mock.showDesktopNotification.mockRejectedValue(new Error('Notification submission failed'))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const receive = desktopPairing({ main: false })
    await receive()
    expect(warning).toHaveBeenCalledOnce()
    expect(mock.requestUserAttention).toHaveBeenCalledExactlyOnceWith(2)
  } finally {
    warning.mockRestore()
  }
})

it('refreshes hardware candidates when the phone comes online after desktop startup', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  mock.localMode = true
  const phone = { id: 'phone', name: 'Phone', status: 'PAIRED', token: 'grant', createdAt: '' }
  const snapshot = (online: boolean) => ({ data: { peers: [{ ...phone, online }] } })
  mock.native.mockResolvedValue(snapshot(false))
  await preloadLoginPeers()
  const { SubscriptionClient } = await vi.importActual<typeof import('@/lib/api/subscription-client')>('@/lib/api/subscription-client')
  const send = vi.fn()
  let socket!: SubscriptionCallbacks
  const client = new SubscriptionClient(callbacks => {
    socket = callbacks
    return { send, close: vi.fn() }
  })
  const subscribe = vi.spyOn(graphqlSubscriptions, 'subscribe').mockImplementation(client.subscribe.bind(client))
  try {
    useAppSocket()
    mock.mounted.forEach(fn => fn())
    client.setOperations(subscriptionOperations.filter(op => op.field === 'peersChanged'))
    client.start()
    socket.opened()
    const id = send.mock.calls[0][0].id
    const ready = () => socket.message({ id, type: 'next', payload: { extensions: { subscriptionReady: true } } })
    const changed = () => socket.message({ id, type: 'next', payload: { data: { peersChanged: true } } })
    ready()
    await vi.advanceTimersByTimeAsync(0)
    expect(hardwareCandidates()).toEqual([])
    expect(mock.native).toHaveBeenCalledTimes(2)
    mock.native.mockResolvedValue(snapshot(true))
    changed()
    await vi.advanceTimersByTimeAsync(180_000)
    expect(hardwareCandidates().map(peer => peer.id)).toEqual(['phone'])
    expect(mock.native).toHaveBeenCalledTimes(3)
    mock.native.mockResolvedValue(snapshot(false))
    ready()
    await vi.advanceTimersByTimeAsync(0)
    expect(hardwareCandidates()).toEqual([])
    mock.unmounted.forEach(fn => fn())
    changed()
    expect(mock.native).toHaveBeenCalledTimes(4)
    expect(send).toHaveBeenLastCalledWith({ type: 'complete', id })
  } finally {
    client.stop()
    subscribe.mockRestore()
  }
})


it('projects native peer transport snapshots in order and removes its listener when the view closes', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  mock.localMode = true
  useAppSocket()
  mock.mounted.forEach(fn => fn())
  await vi.advanceTimersByTimeAsync(0)
  const forward = mock.nativeEvents.get('peerTransportsChanged')!
  expect(forward).toBeTypeOf('function')
  forward({ payload: { active: [{ peerId: 'first', transport: 'LAN' }, { peerId: 'second', transport: 'BLE' }] } })
  expect([...peerCacher.currentTransportMap.value]).toEqual([['first', 'LAN'], ['second', 'BLE']])
  forward({ payload: { active: [{ peerId: 'first', transport: 'AWARE' }] } })
  expect([...peerCacher.currentTransportMap.value]).toEqual([['first', 'AWARE']])
  forward({ payload: { active: [] } })
  expect(peerCacher.currentTransportMap.value.size).toBe(0)
  forward({ payload: { active: [{ peerId: 'first', transport: 'BLE' }] } })
  mock.unmounted.forEach(fn => fn())
  expect(mock.nativeEvents.has('peerTransportsChanged')).toBe(false)
  expect(peerCacher.currentTransportMap.value.size).toBe(0)
  forward({ payload: { active: [{ peerId: 'first', transport: 'BLE' }] } })
  expect(peerCacher.currentTransportMap.value.size).toBe(0)
})
