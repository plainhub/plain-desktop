import { writeBrowserDownload } from '@/lib/browser-download-directory'
import { reactive } from 'vue'
import { zipTasks, type ZipProgress } from '@/lib/transfer-progress'
import { saveBrowserLink, getFileId, getFileUrl } from '@/lib/api/file'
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
  const receipt = result.data.createZip
  const progress = reactive<ZipProgress>({ context, status: receipt.status, bytes: 0, total: 0 })
  zipTasks.set(receipt.id, progress)
  try {
    const task = await waitForFileTask(receipt, status => { progress.status = status })
    if (context !== getGraphqlContextKey()) return
    if (task.status !== 'DONE') throw new GqlError(task.error || 'Unable to prepare ZIP')
    const id = getFileId(key, `${target}${task.id}.zip`)
    const url = getFileUrl(id, '', FileAction.Download)
    progress.status = 'SAVING'
    if (!await writeBrowserDownload(url, name, update => Object.assign(progress, update))) {
      if (context === getGraphqlContextKey()) saveBrowserLink(url, name)
      return
    }
    progress.status = 'DONE'
    const cleanup = await execute<{ deleteFileTasks: boolean }>(deleteFileTasksGQL, { query: `ids:${task.id}` })
    if (cleanup.errors?.length) throw GqlError.fromGraphql(cleanup.errors[0])
  } catch (error) {
    progress.status = 'ERROR'
    throw error
  } finally {
    zipTasks.delete(receipt.id)
  }
}
