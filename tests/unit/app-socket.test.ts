import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  mounted: [] as Array<() => void>,
  unmounted: [] as Array<() => void>,
  listeners: new Map<string, (value: any) => void>(),
  route: { name: 'home' },
  emit: vi.fn(),
  changeColor: vi.fn(),
  getCurrentMode: vi.fn(),
  addMediaListener: vi.fn(),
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
  subscribe: (name: string, handler: (value: any) => void) => { mock.listeners.set(name, handler); return () => mock.listeners.delete(name) },
  onConnectionChange: (handler: (value: boolean | null) => void) => { mock.listeners.set('connection', handler); return () => mock.listeners.delete('connection') },
} }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: mock.emit, on: vi.fn() } }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/api', () => ({ getUrlToken: () => 'fixture', setLocalServerPort: vi.fn(), setLocalServerHttpsPort: vi.fn() }))
vi.mock('@/lib/device/login-peers', () => ({ subscribeLoginPeerUpdates: vi.fn() }))
vi.mock('@/lib/theme', () => ({ changeColor: mock.changeColor, getCurrentMode: mock.getCurrentMode }))
vi.mock('@/lib/api/file', () => ({ tokenToKey: () => new Uint8Array(32) }))
vi.mock('@/lib/prefs/core', () => ({ preload: vi.fn() }))
vi.mock('@/lib/prefs/appearance', () => ({ apply: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))

import { useAppSocket } from '../../src/hooks/app-socket'

beforeEach(() => {
  mock.route.name = 'home'
  mock.mounted.length = 0
  mock.unmounted.length = 0
  mock.listeners.clear()
  mock.emit.mockClear()
  mock.changeColor.mockClear()
  mock.getCurrentMode.mockReturnValue('OFF')
  mock.addMediaListener.mockClear()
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
