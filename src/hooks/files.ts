import { startBrowserDownloads, startDownloads } from '@/lib/download-batch'
import { canPickDownloadDirectory, getActiveBrowserDownloadDirectory } from '@/lib/browser-download-directory'
import type { ArchiveSelection } from '@/lib/download-dir'
import { useOpenMedia } from '@/hooks/open-media'
import { downloadDirectoryZip } from '@/lib/directory-zip-download'
import { joinPath, normalizeDirectoryPath } from '@/lib/file-path'
import { showActionError } from '@/hooks/show-action-error'
import { usePageScope } from '@/hooks/page-scope'
import { FileAction } from '@/lib/api/file-action'
import { HttpErrorCode } from '@/lib/api/http-error-code'
import { openNative, openSubscriptionConnection } from '@/lib/api/subscription-connection'
import { subscriptionOperations } from '@/lib/api/subscription-operations'
import { SubscriptionClient, graphqlSubscriptions } from '@/lib/api/subscription-client'
import { getRemoteClientId } from '@/lib/device/client-id'
import { isLocalMode } from '@/lib/device/local-mode'
import type { NativeTarget } from '@/lib/api/native-client'
import { computed, onUnmounted, ref, shallowRef, type Ref } from 'vue'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { GqlError } from '@/lib/api/gql-error'
import { generateRecordId } from '@/lib/record-id.generated'
import { createDirGQL, initMutation, renameFileGQL, setTempValueGQL } from '@/lib/api/mutation'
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

function volumeSource(client: SubscriptionClient) {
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
    const unsubscribe = client.subscribe('volumeChanged', (volumes) => {
      storageVolumes.value = volumes
      volumesError.value = ''
      volumesLoading.value = false
    }, failed)
    const stopConnection = client.onConnectionChange((connected) => {
      if (connected === false) failed()
      if (connected === null) {
        storageVolumes.value = []
        volumesError.value = ''
        volumesLoading.value = true
      }
    })
    return () => { unsubscribe(); stopConnection() }
  }

  return function useSource(enabled: boolean) {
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
}

const useCurrentVolumes = volumeSource(graphqlSubscriptions)

export function useVolumes(enabled = true, device?: string) {
  if (device === undefined) return useCurrentVolumes(enabled)
  const client = new SubscriptionClient(callbacks => __IS_TAURI__
    ? openNative(callbacks, device ? { kind: 'PEER', peerId: device } : { kind: 'LOCAL' })
    : openSubscriptionConnection(callbacks, device))
  client.setOperations(subscriptionOperations)
  const source = volumeSource(client)(enabled)
  usePageScope(scope => {
    client.start()
    scope.onDispose(() => client.stop())
  })
  return source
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

interface DownloadEntry {
  path: string
  size?: number
  fileName?: string
  mediaId?: string
  isDir?: boolean
}

function downloadTarget(): NativeTarget {
  return isLocalMode() ? { kind: 'LOCAL' } : { kind: 'PEER', peerId: getRemoteClientId() }
}

function downloadArchive(key: Uint8Array | null, name: string, selection: ArchiveSelection | (() => Promise<ArchiveSelection>)) {
  if (__IS_TAURI__) {
    const source = typeof selection === 'function' ? async () => ({ archive: await selection() }) : { archive: selection }
    startDownloads(downloadTarget(), [{ name, source }], 'files')
    return
  }
  function archiveUrl(request: ArchiveSelection) {
    const id = encryptUrlParams(key, JSON.stringify({ ...request, name: 'id' in request ? '' : name }))
    return getProxyUrl(`/zip/files?id=${encodeURIComponent(id)}`)
  }
  function save(request: ArchiveSelection) {
    download(archiveUrl(request), name)
  }
  if (canPickDownloadDirectory) {
    return getActiveBrowserDownloadDirectory().then(directory => {
      if (directory) {
        const source = typeof selection === 'function'
          ? async () => ({ url: archiveUrl(await selection()) })
          : { url: archiveUrl(selection) }
        startBrowserDownloads([{ name, source }], 'files', directory)
        return
      }
      return typeof selection === 'function' ? selection().then(save) : save(selection)
    })
  }
  return typeof selection === 'function' ? selection().then(save) : save(selection)
}

export const useDownload = (urlTokenKey: Ref<Uint8Array | null>) => {
  function fileUrl({ path, isDir, mediaId = '', fileName }: DownloadEntry) {
    const id = getFileId(urlTokenKey.value, path, mediaId, undefined, fileName)
    return isDir ? getProxyUrl(`/zip/dir?id=${encodeURIComponent(id)}`) : getFileUrl(id, '', FileAction.Download)
  }

  function fileName({ path, fileName, isDir }: DownloadEntry) {
    return fileName || (isDir ? `${getFileName(normalizeDirectoryPath(path))}.zip` : getFileName(path))
  }

  async function downloadEach(entries: DownloadEntry[], label = 'files') {
    if (!entries.length) return
    const entry = entries[0]
    if (!__IS_TAURI__ && entries.length === 1 && entry.isDir) {
      await downloadDirectoryZip(urlTokenKey.value, entry.path, fileName(entry)).catch(showActionError)
      return
    }
    if (__IS_TAURI__) {
      startDownloads(downloadTarget(), entries.map(entry => ({
        name: fileName(entry), size: entry.isDir ? 0 : entry.size,
        source: entry.isDir ? { directory: entry.path } : entry.mediaId ? { media: entry.mediaId } : { path: entry.path },
      })), label)
      return
    }
    if (canPickDownloadDirectory) {
      const directory = await getActiveBrowserDownloadDirectory()
      if (directory) {
        startBrowserDownloads(entries.map(entry => ({
          name: fileName(entry),
          size: entry.isDir ? 0 : entry.size,
          source: { url: fileUrl(entry) },
        })), label, directory)
        return
      }
    }
    for (const entry of entries) {
      download(fileUrl(entry), fileName(entry))
      if (entries.length > 1) await new Promise(resolve => setTimeout(resolve, 250))
    }
  }

  return {
    downloadEach,
    downloadFile(path: string, fileName?: string, mediaId = '') {
      return downloadEach([{ path, fileName, mediaId }])
    },
    downloadFileAs({ path }: Pick<IFile, 'path'>) {
      return downloadAs({ path, target: downloadTarget() })
    },
    downloadDir(path: string, fileName?: string) {
      return downloadEach([{ path, fileName, isDir: true }])
    },
    downloadFiles(paths: string[]) {
      const execute = bindGraphqlClient()
      const value = JSON.stringify(paths.map(path => ({ path })))
      return downloadArchive(urlTokenKey.value, 'download.zip', async () => {
        const result = await execute<GqlResultType<'setTempValueGQL'>>(setTempValueGQL, { key: generateRecordId(), value })
        if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
        return { type: 'FILE', id: result.data.setTempValue.key }
      })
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

      downloadArchive(urlTokenKey.value, typeof fileName === 'function' ? fileName() : fileName, { query: q, type })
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
