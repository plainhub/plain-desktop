import { createFile } from '@/lib/tauri-plugins'
import { joinPath } from '@/lib/file-path'
import { readDesktopDirectories } from './desktop-download-directories'
import { GqlError } from '@/lib/api/gql-error'
import { getProxyUrl } from '@/lib/api/api'
import { nativeGraphql, nativeViewScope, type NativeTarget } from '@/lib/api/native-client'
import { Channel, invoke } from '@/lib/api/native-invoke'
import { isNativeResourceUrl, nativeResourceReference } from '@/hooks/native-resource-url'

export type FileReference = { path: string; target: NativeTarget }
export type DownloadReference = string | FileReference

export type ArchiveSelection = { type: string; query: string } | { type: 'FILE'; id: string }
export type DownloadSource = { path: string } | { media: string } | { directory: string } | { archive: ArchiveSelection }
export type DownloadAction = 'pause' | 'resume' | 'cancel'

export async function controlDownload(id: number, action: DownloadAction) {
  return invoke<void>('native_resource_download_control', { scope: await nativeViewScope(), id, action })
}

export type DownloadEvent =
  | { kind: 'ready'; id: number }
  | { index: number; kind: 'progress'; bytes: number; total: number }
  | { index: number; kind: 'saved'; path: string }
  | { index: number; kind: 'failed'; error: string }

export async function downloadResources(target: NativeTarget, directory: string, files: (DownloadSource & { name: string })[], update: (event: DownloadEvent) => void) {
  const scope = await nativeViewScope()
  const channel = new Channel<DownloadEvent>(update)
  await invoke<void>('native_resource_download', { target, scope, directory, files, channel })
}

export function isDownloadReference(path: string) {
  return !/^(https?:|blob:|fsid:|content:|ph:)/i.test(path)
}

function resourceSource(url: string, reference?: DownloadReference): FileReference | null {
  if (isNativeResourceUrl(url)) return nativeResourceReference(url)
  if (!reference || typeof reference === 'string' || !isDownloadReference(reference.path)) return null
  return reference
}

// Local captures have no peer resource URL. Use the same destination as other
// downloads and the write_file command allowed by the desktop capability.
export async function saveBlobToDir(blob: Blob, name: string): Promise<string> {
  if (!name || /[\\/]/.test(name)) throw new Error('Expected a filename')
  const [directory] = await readDesktopDirectories()
  const path = joinPath(directory, name)
  await createFile(path, new Uint8Array(await blob.arrayBuffer()))
  return path
}

export async function downloadToDir(url: string, name: string, reference?: DownloadReference): Promise<string> {
  const resource = resourceSource(url, reference)
  const source = resource ? '' : downloadSource(url)
  const [directory] = await readDesktopDirectories()
  if (!resource) return copyDownload(source, directory, name)
  return new Promise<string>((resolve, reject) => {
    downloadResources(resource.target, directory, [{ path: resource.path, name }], event => {
      if (event.kind === 'saved') resolve(event.path)
      if (event.kind === 'failed') reject(new Error(event.error))
    }).catch(reject)
  })
}

export function downloadSource(url: string) {
  const { pathname, search } = new URL(url)
  return getProxyUrl(pathname + search)
}

export async function copyDownload(source: string, directory: string, name: string) {
  const response = await nativeGraphql<{
    data?: { copyFileToDirectory: string }
    errors?: Array<{ message: string }>
  }>({
    query: 'mutation($source:String!,$directory:String!,$name:String!){copyFileToDirectory(src:$source,directory:$directory,name:$name)}',
    variables: { source, directory, name },
  }, 24 * 60 * 60 * 1000)
  if (response.errors?.length) throw GqlError.fromGraphql(response.errors[0])
  const path = response.data?.copyFileToDirectory
  if (typeof path !== 'string' || !path) throw new Error('Download did not produce a file')
  return path
}

export async function downloadAs(reference: FileReference, name: string): Promise<string | null> {
  const source = isNativeResourceUrl(reference.path) ? nativeResourceReference(reference.path) : reference
  return invoke('native_resource_save_as', { ...source, scope: await nativeViewScope(), name })
}

export { revealItemInDir as revealInFolder } from '@/lib/tauri-plugins'
