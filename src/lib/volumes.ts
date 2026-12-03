import { DriveType } from '@/lib/status'
import type { IStorageMount } from '@/lib/interfaces'

export function getStorageVolumeTitle(v: IStorageMount, t: (key: string) => string): string {
  if (v.name) return v.name
  if (v.driveType === DriveType.APP) return t('app_data')
  if (v.mountPoint === '/') return t('internal_storage')
  const total = v.totalBytes
  if (v.fsType?.toLowerCase() === 'vfat' && total != null && total > 0 && total < 2_000_000_000) return t('efi_partition')
  if (v.driveType === DriveType.SDCARD) return t('sdcard')
  if (v.driveType === DriveType.INTERNAL_STORAGE) return t('internal_storage')
  return v.mountPoint || v.path || t('usb_storage')
}
