import { useOpenMedia } from '@/hooks/open-media'
import { joinPath, normalizeDirectoryPath } from '@/lib/file-path'
import { showActionError } from '@/hooks/show-action-error'
import { usePageScope } from '@/hooks/page-scope'
import { FileAction } from '@/lib/api/file-action'
import { HttpErrorCode } from '@/lib/api/http-error-code'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { getRemoteClientId } from '@/lib/device/client-id'
import { isLocalMode } from '@/lib/device/local-mode'
import type { NativeTarget } from '@/lib/api/native-client'
import { computed, onUnmounted, ref, shallowRef, type Ref } from 'vue'
import { copyFilesGQL, moveFilesGQL, createDirGQL, initMutation, renameFileGQL } from '@/lib/api/mutation'
import { waitForFileTask } from '@/lib/api/file-tasks'
import { canView, enrichFile, isAudio, isImage, isVideo, type IFile } from '@/lib/file'
import { initQuery, favoriteFoldersGQL } from '@/lib/api/query'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import { download, downloadAs, encryptUrlParams, getFileId, getFileName, getFileUrl } from '@/lib/api/file'
import type { ISource } from '@/components/lightbox/types'
import { encodeBase64 } from '@/lib/strutil'
import { buildQuery, parseQuery, type IFilterField } from '@/lib/search'
import { arrayRemove } from '@/lib/array'
import { getProxyUrl } from '@/lib/api/api'
import type { IApp, IFileFilter, IFavoriteFolder, Volume } from '@/lib/interfaces'
import emitter from '@/plugins/eventbus'

export const useCreateDir = (urlTokenKey: Ref<Uint8Array | null>, items: Ref<IFile[]>) => {
  const createPath = ref('')

  return {
    createPath,
    createVariables(value: string) {
      return { path: joinPath(createPath.value, value) }
    },
    createMutation() {
      const m = initMutation({ document: createDirGQL }, showActionError)
      m.onDone((r: any) => {
        const d = r?.data?.createDir
        if (d) {
          arrayRemove(items.value, (it: IFile) => it.path === d.path)
          items.value.unshift(enrichFile(d))
        }
      })
      return m
    },
  }
}

export const useRename = <T extends Pick<IFile, 'path'> = IFile>(fetch: () => void) => {
  const { t } = useI18n()
  const renameItem = shallowRef<T>()
  const renamedPath = ref<string | null>(null)
  return {
    renameItem,
    renamedPath,
    renameDone(newName: string) {
      if (!renamedPath.value) {
        toast(t('rename_failed'), 'error')
        return false
      }
      fetch()
      return true
    },
    renameMutation() {
      renamedPath.value = null
      const mutation = initMutation({ document: renameFileGQL }, showActionError)
      mutation.onDone((result) => { renamedPath.value = result.data?.renameFile ?? null })
      return mutation
    },
    renameVariables(value: string) {
      return { path: renameItem.value?.path, name: value }
    },
  }
}

const storageVolumes = shallowRef<Volume[]>([])
const volumesLoading = ref(true)
const volumesError = ref('')
let volumeUsers = 0
let stopVolumes: (() => void) | undefined

function subscribeVolumes() {
  volumesLoading.value = true
  volumesError.value = ''
  function failed() {
    volumesLoading.value = false
    volumesError.value = HttpErrorCode.NetworkError
  }
  const unsubscribe = graphqlSubscriptions.subscribe('volumeChanged', (volumes) => {
    storageVolumes.value = volumes
    volumesError.value = ''
    volumesLoading.value = false
  }, failed)
  const stopConnection = graphqlSubscriptions.onConnectionChange((connected) => {
    if (connected === false) failed()
    if (connected === null) {
      storageVolumes.value = []
      volumesError.value = ''
      volumesLoading.value = true
    }
  })
  return () => { unsubscribe(); stopConnection() }
}

export function useVolumes(enabled = true) {
  usePageScope(scope => {
    if (!enabled) return
    if (volumeUsers++ === 0) stopVolumes = subscribeVolumes()
    scope.onDispose(() => {
      if (--volumeUsers > 0) return
      stopVolumes?.()
      stopVolumes = undefined
      storageVolumes.value = []
    })
  })
  return {
    storageVolumes,
    loading: volumesLoading,
    error: volumesError,
    refresh() {
      if (!stopVolumes) return
      stopVolumes()
      stopVolumes = subscribeVolumes()
    },
  }
}

export const useFavoriteFolders = () => {
  const favoriteFolders = ref<IFavoriteFolder[]>([])
  const { refetch } = initQuery({
    handle: (data: { favoriteFolders: IFavoriteFolder[] }, error: string) => {
      if (!error) {
        favoriteFolders.value = data?.favoriteFolders ?? []
      }
    },
    document: favoriteFoldersGQL,
  })

  const refetchHandler = () => {
    refetch()
  }
  emitter.on('refetch_favorite_folders', refetchHandler)
  onUnmounted(() => emitter.off('refetch_favorite_folders', refetchHandler))

  return { favoriteFolders, refetch }
}

export const useDownload = (urlTokenKey: Ref<Uint8Array | null>) => {
  return {
    async downloadFile(path: string, fileName?: string, mediaId = '') {
      const name = fileName || getFileName(path)
      const id = getFileId(urlTokenKey.value, path, mediaId)
      const url = getFileUrl(id, '', FileAction.Download)
      const target: NativeTarget = isLocalMode() ? { kind: 'LOCAL' } : { kind: 'PEER', peerId: getRemoteClientId() }
      download(url, name, false, { path, target })
    },
    async downloadFileAs(path: string) {
      const id = getFileId(urlTokenKey.value, path)
      const url = getFileUrl(id, '', FileAction.Download)
      const target: NativeTarget = isLocalMode() ? { kind: 'LOCAL' } : { kind: 'PEER', peerId: getRemoteClientId() }
      downloadAs(url, getFileName(path), { path, target })
    },
    async downloadDir(path: string, fileName?: string) {
      const name = fileName || `${getFileName(normalizeDirectoryPath(path))}.zip`
      const id = getFileId(urlTokenKey.value, path)
      const url = getProxyUrl(`/zip/dir?id=${encodeURIComponent(id)}`)
      download(url, name)
    },
    downloadFiles(key: string) {
      const id = encryptUrlParams(
        urlTokenKey.value,
        JSON.stringify({
          id: key,
          type: 'FILE',
          name: '',
        })
      )

      download(getProxyUrl(`/zip/files?id=${encodeURIComponent(id)}`), 'download.zip')
    },
  }
}

export function useFileLightbox(items: Ref<IFile[]>, readOnly = false) {
  const sources = computed<ISource[]>(() => items.value
    .filter(item => !item.isDir && canView(item.name))
    .map(item => ({
      path: item.path, src: '', name: item.name, size: item.size,
      updatedAt: item.updatedAt, durationMs: 0, data: item,
    })))
  const { open } = useOpenMedia(sources, { readOnly })
  return (item: IFile) => open(sources.value.findIndex(source => source.path === item.path))
}

export const useCopyPaste = (items: Ref<IFile[]>, isCut: Ref<boolean>, selectedFiles: Ref<IFile[]>, refetchFiles: () => void) => {
  const copyTask = initMutation({ document: copyFilesGQL }, showActionError)
  const moveTask = initMutation({ document: moveFilesGQL }, showActionError)
  const loading = ref(false)
  const { t } = useI18n()

  return {
    loading,
    canPaste() {
      return selectedFiles.value.length > 0
    },
    copy(ids: string[]) {
      selectedFiles.value = items.value.filter((it) => ids.includes(it.id))
      isCut.value = false
    },
    cut(ids: string[]) {
      selectedFiles.value = items.value.filter((it) => ids.includes(it.id))
      isCut.value = true
    },
    async paste(dir: string) {
      const selection = selectedFiles.value
      if (!selection.length || loading.value) return
      const variables = { src: selection.map(file => file.path), dst: dir }
      loading.value = true
      try {
        const receipt = isCut.value
          ? (await moveTask.mutate(variables))?.data.moveFiles
          : (await copyTask.mutate(variables))?.data.copyFiles
        if (receipt) {
          const task = await waitForFileTask(receipt)
          if (task.status === 'ERROR') toast(t(task.error))
          if (selectedFiles.value === selection) {
            const completed = new Set(task.completedPaths)
            selectedFiles.value = selection.filter(file => !completed.has(file.path))
          }
        }
      } catch (error) {
        showActionError(error)
      } finally {
        loading.value = false
        refetchFiles()
      }
    },
  }
}

export function getFileDir(fileName: string) {
  let dir = 'Documents'
  if (isImage(fileName)) {
    dir = 'Pictures'
  } else if (isVideo(fileName)) {
    dir = 'Movies'
  } else if (isAudio(fileName)) {
    dir = 'Music'
  }
  return dir
}

export const useDownloadItems = (
  urlTokenKey: Ref<Uint8Array | null>,
  type: string,
  clearSelection: () => void,
  fileName: string | (() => string)
) => {
  const { t } = useI18n()

  return {
    downloadItems: async (realAllChecked: boolean, ids: string[], query: string) => {
      let q = query
      if (!realAllChecked) {
        if (ids.length === 0) {
          toast(t('select_first'), 'error')
          return
        }
        q = `ids:${ids.join(',')}`
      }

      // Generate dynamic filename if function is provided
      const finalFileName = typeof fileName === 'function' ? fileName() : fileName

      const id = encryptUrlParams(
        urlTokenKey.value,
        JSON.stringify({
          query: q,
          type: type,
          name: finalFileName,
        })
      )
      download(getProxyUrl(`/zip/files?id=${encodeURIComponent(id)}`), finalFileName)
      clearSelection()
    },
  }
}

export const useSearch = () => {
  return {
    parseQ: (filter: IFileFilter, q: string) => {
      const fields = parseQuery(q)
      filter.showHidden = false
      filter.text = ''
      filter.parent = ''
      filter.rootPath = ''
      filter.fileSize = undefined
      fields.forEach((it) => {
        if (it.name === 'text') {
          filter.text = it.value
        } else if (it.name === 'parent') {
          filter.parent = it.value
        } else if (it.name === 'type') {
          filter.type = it.value
        } else if (it.name === 'root_path') {
          filter.rootPath = it.value
        } else if (it.name === 'show_hidden') {
          filter.showHidden = it.value === 'true'
        } else if (it.name === 'file_size') {
          filter.fileSize = it.op + it.value
        }
      })
    },
    buildQ: (filter: IFileFilter): string => {
      const fields: IFilterField[] = []
      if (filter.parent !== '') {
        fields.push({
          name: 'parent',
          op: '',
          value: filter.parent,
        })
      }

      if (filter.type !== '') {
        fields.push({
          name: 'type',
          op: '',
          value: filter.type,
        })
      }

      if (filter.text !== '') {
        fields.push({
          name: 'text',
          op: '',
          value: filter.text,
        })
      }

      if (filter.rootPath !== '') {
        fields.push({
          name: 'root_path',
          op: '',
          value: filter.rootPath,
        })
      }

      if (filter.showHidden) {
        fields.push({
          name: 'show_hidden',
          op: '',
          value: filter.showHidden ? 'true' : 'false',
        })
      }

      if (filter.fileSize !== undefined && filter.fileSize !== '') {
        const match = filter.fileSize.match(/^([><=!]+)?(.+)$/)
        if (match) {
          const op = match[1] || ''
          const value = match[2]
          fields.push({
            name: 'file_size',
            op: op,
            value: value,
          })
        }
      }

      return encodeBase64(buildQuery(fields))
    },
  }
}
