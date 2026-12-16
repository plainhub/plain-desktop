import { expect, it, vi } from 'vitest'
import capabilities from '../../src-tauri/capabilities/default.json'
import { invoke } from '@/lib/api/native-invoke'
import { openCameraSettings, openSoundSettings } from '@/views/home/hardware-sharing'

vi.mock('@/lib/api/native-invoke', () => ({ invoke: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({}))
vi.mock('@/lib/device/login-peers', () => ({}))

it('opens the Camera Extensions sheet and restricts the opener to the exact settings URLs', async () => {
  const url = 'x-apple.systempreferences:com.apple.ExtensionsPreferences?extensionPointIdentifier=com.apple.system_extension.cmio.extension-point'
  await openCameraSettings()
  expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin:opener|open_url', { url })
  const opener = capabilities.permissions.find(p => typeof p === 'object' && p.identifier === 'opener:allow-open-url')
  expect(opener).toMatchObject({
    allow: [
      { url: 'ms-settings:sound' },
      { url: 'x-apple.systempreferences:com.apple.Sound-Settings.extension' },
      { url: url.replace('?', '[?]') },
    ],
  })
})

it('opens the Windows sound page for loopback and preserves macOS settings', async () => {
  await openSoundSettings('loopback')
  expect(invoke).toHaveBeenLastCalledWith('plugin:opener|open_url', { url: 'ms-settings:sound' })
  await openSoundSettings('settings')
  expect(invoke).toHaveBeenLastCalledWith('plugin:opener|open_url', { url: 'x-apple.systempreferences:com.apple.Sound-Settings.extension' })
})
