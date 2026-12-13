import type { bindGraphqlClient } from '@/lib/api/gql-client'
import { computed, ref, watch } from 'vue'
import toast from '@/components/toaster'
import { useI18n } from 'vue-i18n'
import { directoryEntriesGQL, initLazyQuery } from '@/lib/api/query'
import type { Volume } from '@/lib/interfaces'
import type { IFile } from '@/lib/file'
import { getFileName } from '@/lib/api/file'
import { sortVolumes } from '@/lib/storage'
import { directoryPathKey, directoryWithinRoot, findDirectoryVolume, normalizeDirectoryPath } from '@/lib/file-path'
import { useVolumes } from '@/hooks/files'

export type DirectoryPickerVolume = Pick<Volume, 'name'> & { mountPoint: string }

export function useDirectoryPicker(initialPath: string, volume?: DirectoryPickerVolume, device?: string, request?: ReturnType<typeof bindGraphqlClient>) {
  const { t } = useI18n()

  const { storageVolumes, loading, error: volumesError, refresh: refreshVolumes } = useVolumes(!volume, device)
  const volumes = computed(() => volume ? [] : sortVolumes(storageVolumes.value).filter((entry): entry is Volume & { mountPoint: string } => Boolean(entry.mountPoint)))
  const loadingVolumes = computed(() => !volume && loading.value)
  const rootPath = ref(normalizeDirectoryPath(volume?.mountPoint ?? ''))
  const selectedPath = ref('')
  const dirItems = ref<Pick<IFile, 'path' | 'isDir' | 'isSystem'>[]>([])
  const directoryError = ref('')
  const listingError = computed(() => directoryError.value || (!volume && volumesError.value) || '')

  const firstPath = normalizeDirectoryPath(initialPath)
  const currentDir = computed(() => selectedPath.value || rootPath.value || '/')

  function selectRoot(mountPoint: string) {
    rootPath.value = normalizeDirectoryPath(mountPoint) || '/'
    selectedPath.value = ''
  }

  function selectDirectory(absPath: string) {
    const dir = normalizeDirectoryPath(absPath)
    const volumeMatch = findDirectoryVolume(dir, volume ? [volume] : volumes.value)
    if (!volumeMatch) { toast(t('invalid_file_path'), 'error'); return }
    rootPath.value = normalizeDirectoryPath(volumeMatch.mountPoint)
    selectedPath.value = dir
  }

  function enterDir(absPath: string) {
    if (!directoryWithinRoot(absPath, rootPath.value)) {
      toast(t('invalid_file_path'), 'error')
      return
    }
    selectedPath.value = normalizeDirectoryPath(absPath)
  }

  function dirName(path: string) { return getFileName(path) || path }

  watch([volumes, loadingVolumes, volumesError], ([current, pending, error]) => {
    if (volume || pending || error) return
    const previousRoot = rootPath.value
    if (current.some(mount => directoryPathKey(mount.mountPoint) === directoryPathKey(previousRoot))) return
    if (current.length) {
      selectRoot(current[0].mountPoint)
      if (!previousRoot && firstPath) selectDirectory(firstPath)
    } else {
      rootPath.value = ''
      selectedPath.value = ''
      dirItems.value = []
      directoryError.value = ''
    }
  }, { immediate: true })

  const { loading: listing, fetch: fetchDirs } = initLazyQuery<{ files: Pick<IFile, 'path' | 'isDir' | 'isSystem'>[] }>({
    document: directoryEntriesGQL, request,
    variables: () => ({ root: currentDir.value, offset: 0, limit: 10000, query: '', sortBy: 'NAME_ASC' }),
    handle: (data, error) => {
      if (!rootPath.value) return
      directoryError.value = error
      if (error) { dirItems.value = []; return }
      dirItems.value = (data?.files ?? []).filter((f) => f.isDir).map((f) => ({ ...f, path: normalizeDirectoryPath(f.path) }))
    },
  })

  function reload() {
    dirItems.value = []
    directoryError.value = ''
    if (!volume && volumesError.value) refreshVolumes()
    if (rootPath.value) return fetchDirs(undefined, { latest: true })
  }

  if (volume && firstPath) selectDirectory(firstPath)
  watch([rootPath, currentDir], () => { if (rootPath.value) void reload() }, { immediate: true })

  return { volumes, loadingVolumes, rootPath, currentDir, listing, listingError, dirItems, selectRoot, selectDirectory, enterDir, dirName, reload }
}
