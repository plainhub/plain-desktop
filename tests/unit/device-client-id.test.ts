import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ native: vi.fn(), uuid: vi.fn() }))
vi.mock('@/lib/device/native-settings', () => ({ readNativeDeviceIdentity: mock.native }))
vi.mock('@/lib/device/client-identity.generated', () => ({ generateClientId: mock.uuid }))
let storage: Map<string, string>
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubGlobal('__IS_TAURI__', true)
  storage = new Map()
  vi.stubGlobal('window', { location: { pathname: '/' } })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    clear: () => storage.clear(),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('loads native identity separately from preferences and keeps it when binding a remote target', async () => {
  const identity = await import('@/lib/device/client-id')
  storage.set('client_id', '706c6169-fe7e-818e-a0f0-a71b7c0f3f75')
  mock.native.mockResolvedValue({ clientId: '706c6169-9ef9-80cf-a901-5eec1ab07b61', signaturePublicKey: 'key' })
  expect(identity.getDesktopClientId()).toBe('')
  await identity.preloadClientIdentity()
  window.location.pathname = '/706c6169-8ed4-8fb1-b534-79c532096b42/audios'
  expect(identity.getDesktopClientId()).toBe('706c6169-9ef9-80cf-a901-5eec1ab07b61')
  expect(identity.getActiveClientId()).toBe('706c6169-8ed4-8fb1-b534-79c532096b42')
  window.location.pathname = '/audios'
  expect(identity.getActiveClientId()).toBe('706c6169-9ef9-80cf-a901-5eec1ab07b61')
})

it('creates browser identity once and reuses it without native access', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  mock.uuid.mockReturnValue('706c6169-0000-8000-8000-000000000001')
  const identity = await import('@/lib/device/client-id')
  expect(identity.ensureBrowserClientId()).toBe(false)
  expect(identity.ensureBrowserClientId()).toBe(true)
  expect(identity.getDesktopClientId()).toBe('706c6169-0000-8000-8000-000000000001')
  expect(mock.uuid).toHaveBeenCalledTimes(1)
  expect(mock.native).not.toHaveBeenCalled()
})

it.each([
  'legacy-client',
  '',
  '706c6169000080008000000000000001',
  '706c6169-0000-8000-8000-00000000000z',
  ' 706c6169-0000-8000-8000-000000000001',
  '706c6169-0000-8000-8000-000000000001\n',
])(
  'clears invalid browser identity without changing the URL target for invalid client identity %j',
  async (clientId) => {
    vi.stubGlobal('__IS_TAURI__', false)
    const replacement = '706c6169-0000-8000-8000-000000000002'
    mock.uuid.mockReturnValue(replacement)
    storage.set('client_id', clientId)
    storage.set('auth_token', 'expired-session')
    storage.set('login_identity', 'old-identity')
    storage.set('locale', 'fr')
    const identity = await import('@/lib/device/client-id')
    window.location.pathname = '/706c6169-f06a-88a1-8304-c9424749458d/audios'

    expect(identity.ensureBrowserClientId()).toBe(false)
    expect([...storage.entries()]).toEqual([['client_id', replacement]])
    expect(identity.getRemoteClientId()).toBe('706c6169-f06a-88a1-8304-c9424749458d')
    expect(identity.getActiveClientId()).toBe('706c6169-f06a-88a1-8304-c9424749458d')
    expect(identity.ensureBrowserClientId()).toBe(true)
    expect(mock.uuid).toHaveBeenCalledTimes(1)
    expect(mock.native).not.toHaveBeenCalled()
  },
)

it.each(['706c6169-0000-8000-8000-000000000001', '706C6169-0000-8000-8000-000000000001'])(
  'preserves valid UUID identity %s and browser session',
  async (clientId) => {
    vi.stubGlobal('__IS_TAURI__', false)
    storage.set('client_id', clientId)
    storage.set('auth_token', 'current-session')
    storage.set('locale', 'fr')
    const before = [...storage.entries()]
    const identity = await import('@/lib/device/client-id')

    expect(identity.ensureBrowserClientId()).toBe(true)
    expect([...storage.entries()]).toEqual(before)
    expect(mock.uuid).not.toHaveBeenCalled()
    expect(mock.native).not.toHaveBeenCalled()
  },
)

it('derives each tab’s binding from its own URL without device storage', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const a = '706c6169-8ed4-8fb1-b534-79c532096b42'
  const b = '706c6169-f06a-88a1-8304-c9424749458d'
  const tabA = { location: { pathname: `/${a}/audios` } }
  const tabB = { location: { pathname: `/${b}/audios` } }
  vi.stubGlobal('sessionStorage', new Proxy({}, { get() { throw new Error('No device storage') } }))
  const { getRemoteClientId } = await import('@/lib/device/client-id')
  vi.stubGlobal('window', tabA)
  expect(getRemoteClientId()).toBe(a)
  vi.stubGlobal('window', tabB)
  expect(getRemoteClientId()).toBe(b)
  vi.stubGlobal('window', tabA)
  expect(getRemoteClientId()).toBe(a)
  vi.stubGlobal('window', { location: { pathname: '/audios' } })
  expect(getRemoteClientId()).toBe('')
})
