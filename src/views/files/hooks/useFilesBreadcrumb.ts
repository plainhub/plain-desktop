import { computed, type Ref } from 'vue'
import { getStorageVolumeTitle } from '@/lib/volumes'
import { storageCountText } from '@/lib/storage'
import { directoryPathKey, getDirFromPath, getFileName } from '@/lib/file-path'
import { isZipPath, getZipFilePath, getZipInternalPath, ZIP_SEPARATOR, getDirectoryBreadcrumbs } from '@/lib/file'
import type { IFileFilter, Volume } from '@/lib/interfaces'

export function useFilesBreadcrumb(
  filter: IFileFilter,
  rootDir: Ref<string>,
  storageVolumes: Ref<Volume[]>,
  t: (key: string, args?: any) => string,
) {
  const mount = computed(() => {
    const root = directoryPathKey(filter.rootPath)
    return storageVolumes.value.find(m => directoryPathKey(m.mountPoint) === root)
  })
  const title = computed(() => mount.value ? getStorageVolumeTitle(mount.value, t) : filter.rootPath)

  function getPageStats() {
    if (filter.type === 'APP') return t('app_data')
    return storageCountText(mount.value, t)
  }

  const breadcrumbPaths = computed(() => {
    const parent = filter.parent

    if (isZipPath(parent)) {
      const zipFilePath = getZipFilePath(parent)
      const internalPath = getZipInternalPath(parent)

      const paths = getDirectoryBreadcrumbs(getDirFromPath(zipFilePath), rootDir.value, title.value)
      paths.push({ path: zipFilePath + ZIP_SEPARATOR, name: getFileName(zipFilePath) })

      const segments = internalPath.split('/').filter((s) => s.length > 0)
      let currentPath = zipFilePath + ZIP_SEPARATOR
      for (const segment of segments) {
        currentPath += segment + '/'
        paths.push({ path: currentPath, name: segment })
      }
      return paths
    }

    return getDirectoryBreadcrumbs(parent, rootDir.value, title.value)
  })

  return { breadcrumbPaths, getPageStats }
}
