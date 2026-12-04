import type { FileIndexVolume } from '@/lib/api/file-index'
import type { Volume } from '@/lib/interfaces'
import { sortVolumes } from '@/lib/storage'

export function mountedIndexVolumes(storageVolumes: Volume[], volumes: FileIndexVolume[]) {
  const current = new Map(volumes.filter((volume) => volume.isAvailable).map((volume) => [volume.path, volume]))
  return sortVolumes(storageVolumes).flatMap((mount) => {
    const volume = mount.mountPoint && current.get(mount.mountPoint)
    return volume ? [{ mount, volume }] : []
  })
}
