import { expect, it, vi } from 'vitest'
vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
import { getStorageVolumeTitle } from '@/lib/volumes'
import type { IStorageMount } from '@/lib/interfaces'

const t = (key: string) => key
const volume = { mountPoint: '/mnt/usb2', name: 'usb2', driveType: 'USB_STORAGE', totalBytes: 314e9, disk: { model: 'Example Drive' } } as IStorageMount

it('uses the disk model when there is no volume label', () => {
  expect(getStorageVolumeTitle(volume, t)).toBe('Example Drive')
})
it('prefers the display name from Core and uses the volume label as a fallback', () => {
  expect(getStorageVolumeTitle({ ...volume, label: ' Photos ' }, t)).toBe('Photos')
  expect(getStorageVolumeTitle({ ...volume, label: 'Photos', displayName: 'Archive' }, t)).toBe('Archive')
})
it('preserves platform volume names and the unnamed root title', () => {
  expect(getStorageVolumeTitle({ ...volume, disk: undefined, name: 'External Media' }, t)).toBe('External Media')
  expect(getStorageVolumeTitle({ ...volume, mountPoint: '/', name: '/' }, t)).toBe('internal_storage')
})
it('does not append an empty capacity to the model', () => {
  expect(getStorageVolumeTitle({ ...volume, totalBytes: 0 }, t)).toBe('Example Drive')
})

it('uses the system volume name for the root drive', () => {
  const root = { mountPoint: '/', name: 'System Drive' } as IStorageMount
  expect(getStorageVolumeTitle(root, t)).toBe('System Drive')
  expect(getStorageVolumeTitle({ ...root, name: '/' }, t)).toBe('internal_storage')
  expect(getStorageVolumeTitle({ ...root, name: '' }, t)).toBe('internal_storage')
})

it('keeps App Data localized even when its disk has a custom label or alias', () => {
  expect(getStorageVolumeTitle({ ...volume, driveType: 'APP', label: 'Disk label', displayName: 'Archive' }, t)).toBe('app_data')
})
