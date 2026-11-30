import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { showDesktopNotification } from '@/lib/desktop-notification'

const { invoke, isPermissionGranted, requestPermission } = vi.hoisted(() => ({
  invoke: vi.fn(), isPermissionGranted: vi.fn(), requestPermission: vi.fn(),
}))
vi.mock('@/lib/api/native-invoke', () => ({ invoke }))
vi.mock('@/lib/tauri-plugins', () => ({ isPermissionGranted, requestPermission }))

const options = { title: 'Pairing Request' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('__IS_TAURI__', true)
  isPermissionGranted.mockResolvedValue(true)
})
afterEach(() => vi.unstubAllGlobals())

it.each(['Win32', 'Linux x86_64'])('dispatches to the existing Tauri notification plugin on %s', async (platform) => {
  vi.stubGlobal('navigator', { platform })
  expect(await showDesktopNotification(options, false)).toBe(true)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin:notification|notify', { options })
})

it('uses the existing macOS notification path', async () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' })
  expect(await showDesktopNotification(options, false)).toBe(true)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('send_macos_notification', { options })
})

it('does not prompt for permission on a background pairing and preserves existing opt-in behavior for other callers', async () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' })
  isPermissionGranted.mockResolvedValue(false)
  requestPermission.mockResolvedValue('granted')

  expect(await showDesktopNotification(options, false)).toBe(false)
  expect(requestPermission).not.toHaveBeenCalled()
  expect(invoke).not.toHaveBeenCalled()

  expect(await showDesktopNotification(options)).toBe(true)
  expect(requestPermission).toHaveBeenCalledOnce()
  expect(invoke).toHaveBeenCalledOnce()
})
