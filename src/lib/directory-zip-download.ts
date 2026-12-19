import { writeBrowserDownload } from '@/lib/browser-download-directory'
import { download, getFileId, getFileUrl } from '@/lib/api/file'
import { FileAction } from '@/lib/api/file-action'
import { waitForFileTask, type FileTask } from '@/lib/api/file-tasks'
import { bindGraphqlClient, getGraphqlContextKey } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import { deleteFileTasksGQL } from '@/lib/api/mutation'

const target = 'cache://archives/'
const createZip = `mutation PrepareDirectoryDownload($paths: [String!]!, $target: String!) {
  createZip(paths: $paths, target: $target) { id status error completedPaths }
}`

export async function downloadDirectoryZip(key: Uint8Array | null, path: string, name: string) {
  if (!key) throw new Error('Download session unavailable')
  const context = getGraphqlContextKey()
  const execute = bindGraphqlClient()
  const result = await execute<{ createZip: Pick<FileTask, 'id' | 'status' | 'error' | 'completedPaths'> }>(
    createZip, { paths: [path], target },
  )
  if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
  if (context !== getGraphqlContextKey()) return
  const task = await waitForFileTask(result.data.createZip)
  if (context !== getGraphqlContextKey()) return
  if (task.status !== 'DONE') throw new Error(task.error || 'Unable to prepare ZIP')
  const id = getFileId(key, `${target}${task.id}.zip`)
  const url = getFileUrl(id, '', FileAction.Download)
  if (!await writeBrowserDownload(url, name)) {
    // The browser owns the download; the page cannot observe its completion.
    if (context === getGraphqlContextKey()) download(url, name)
    return
  }
  const cleanup = await execute<{ deleteFileTasks: boolean }>(deleteFileTasksGQL, { query: `ids:${task.id}` })
  if (cleanup.errors?.length) throw GqlError.fromGraphql(cleanup.errors[0])
}
