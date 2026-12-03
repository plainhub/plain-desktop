import { expect, it, vi } from 'vitest'
vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
import { getStorageVolumeTitle } from '@/lib/volumes'
import type { IStorageMount } from '@/lib/interfaces'

const t = (key: string) => key

it('returns the mount name supplied by Core', () => {
  const volume = { name: 'Archive', mountPoint: '/mnt/usb2', fsType: 'vfat', totalBytes: 500e6, driveType: 'USB_STORAGE' } as IStorageMount
  expect(getStorageVolumeTitle(volume, t)).toBe('Archive')
  expect(getStorageVolumeTitle({ ...volume, name: '  Photo drive  ' }, t)).toBe('  Photo drive  ')
})

it('keeps existing localized titles for mounts with no supplied name', () => {
  const volume = { name: '', mountPoint: '/mnt/usb2', fsType: 'vfat', totalBytes: 500e6, driveType: 'USB_STORAGE' } as IStorageMount
  expect(getStorageVolumeTitle(volume, t)).toBe('efi_partition')
  expect(getStorageVolumeTitle({ ...volume, mountPoint: '/' }, t)).toBe('internal_storage')
  expect(getStorageVolumeTitle({ ...volume, driveType: 'APP' }, t)).toBe('app_data')
  expect(getStorageVolumeTitle({ ...volume, fsType: 'ext4' }, t)).toBe('/mnt/usb2')
})
