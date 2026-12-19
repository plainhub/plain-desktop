import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, wait, write, browser, context } = vi.hoisted(() => ({
  execute: vi.fn(), wait: vi.fn(), write: vi.fn(), browser: vi.fn(), context: vi.fn(),
}))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => execute, getGraphqlContextKey: context }))
vi.mock('@/lib/api/file-tasks', () => ({ waitForFileTask: wait }))
const { directory } = vi.hoisted(() => ({ directory: vi.fn() }))
vi.mock('@/lib/browser-download-directory', () => ({
  getActiveBrowserDownloadDirectory: directory,
  authorizeBrowserDownloadDirectory: directory,
  formatBrowserDownloadDirectory: () => 'Downloads',
  writeFileToBrowserDirectory: write,
}))
vi.mock('@/lib/download-records', () => ({ nextTaskTime: Date.now }))
vi.mock('@/lib/download-dir', () => ({}))
vi.mock('@/lib/desktop-download-directories', () => ({}))
import { controlDownloads } from '@/lib/download-batch'
vi.mock('@/lib/api/file', () => ({
  saveBrowserLink: browser,
  getFileId: (_: Uint8Array, path: string) => path,
  getFileUrl: (id: string) => `/fs?id=${id}&action=DOWNLOAD`,
}))
vi.mock('@/lib/api/mutation', () => ({ deleteFileTasksGQL: 'delete tasks' }))
import { transferIndicator, downloadBatches } from '@/lib/transfer-progress'
import { downloadDirectoryZip } from '@/lib/directory-zip-download'

const key = new Uint8Array(32)
const receipt = { id: 'zip-task', status: 'QUEUED', error: '', completedPaths: [] }
const url = '/fs?id=cache://archives/zip-task.zip&action=DOWNLOAD'

beforeEach(() => {
  vi.resetAllMocks()
  downloadBatches.clear()
  directory.mockResolvedValue({ handle: 'folder' })
  context.mockReturnValue('device-a')
  execute.mockResolvedValueOnce({ data: { createZip: receipt } })
    .mockResolvedValue({ data: { deleteFileTasks: true } })
  wait.mockResolvedValue({ ...receipt, status: 'DONE' })
})

describe('web directory ZIP download', () => {
  it('cleans only the prepared task after the local write resolves', async () => {
    const saved = Promise.withResolvers<number>()
    write.mockReturnValue(saved.promise)
    await downloadDirectoryZip(key, '/photos', 'photos.zip')
    await vi.waitFor(() => expect(write).toHaveBeenCalledWith('folder', url, 'photos.zip', expect.any(Object)))
    write.mock.calls[0][3].onProgress({ bytes: 4, total: 16 })
    expect(transferIndicator(downloadBatches.values())).toEqual({ active: 1, failures: 0, progress: 25 })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[1]).toEqual({ paths: ['/photos'], target: 'cache://archives/' })
    saved.resolve(16)
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2))
    expect(transferIndicator(downloadBatches.values()).active).toBe(0)
    expect(execute).toHaveBeenLastCalledWith('delete tasks', { query: 'ids:zip-task' })
    expect(browser).not.toHaveBeenCalled()
  })

  it('does not confirm or delete an unobservable browser download', async () => {
    directory.mockResolvedValue(null)
    await downloadDirectoryZip(key, '/photos', 'photos.zip')
    expect(browser).toHaveBeenCalledWith(url, 'photos.zip')
    expect(downloadBatches.size).toBe(0)
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('does not delete a file after an unsuccessful write', async () => {
    write.mockRejectedValue(new Error('write interrupted'))
    await downloadDirectoryZip(key, '/photos', 'photos.zip')
    await vi.waitFor(() => expect(downloadBatches.get(receipt.id)?.failedItems).toHaveLength(1))
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('does not hand off a failed preparation', async () => {
    wait.mockResolvedValue({ ...receipt, status: 'ERROR', error: 'missing folder' })
    await expect(downloadDirectoryZip(key, '/photos', 'photos.zip')).rejects.toThrow('missing folder')
    expect(write).not.toHaveBeenCalled()
    expect(browser).not.toHaveBeenCalled()
  })
})

it('preserves the server ZIP failure through the Web action error handler', async () => {
  const { showActionError } = await import('@/hooks/show-action-error')
  const { default: emitter } = await import('@/plugins/eventbus')
  const toast = vi.fn()
  emitter.on('toast', toast)
  try {
    wait.mockResolvedValue({ ...receipt, status: 'ERROR', error: 'Directory not found' })
    await downloadDirectoryZip(key, '/Download', 'Download.zip').catch(showActionError)
    expect(toast).toHaveBeenCalledWith('Directory not found')
  } finally {
    emitter.off('toast', toast)
  }
})

it('ends a deleted directory task without saving or reporting failure', async () => {
  wait.mockResolvedValue(undefined)
  await expect(downloadDirectoryZip(key, '/photos', 'photos.zip')).resolves.toBeUndefined()
  expect(downloadBatches.size).toBe(0)
  expect(write).not.toHaveBeenCalled()
  expect(browser).not.toHaveBeenCalled()
  expect(execute).toHaveBeenCalledTimes(1)
})

it('keeps an abortable download row while the prepared ZIP is still being saved', async () => {
  write.mockImplementation((_dir, _url, _name, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
  await downloadDirectoryZip(key, '/photos', 'photos.zip')
  await vi.waitFor(() => expect(write).toHaveBeenCalled())
  const { signal, onProgress } = write.mock.calls[0][3]
  onProgress({ bytes: 11, total: 100 })
  expect(transferIndicator(downloadBatches.values()).progress).toBe(11)
  const batch = downloadBatches.get(receipt.id)!
  await controlDownloads(batch, 'cancel')
  expect(signal.aborted).toBe(true)
  onProgress({ bytes: 33, total: 100 })
  expect(downloadBatches.size).toBe(0)
  expect(transferIndicator(downloadBatches.values())).toEqual({ active: 0, failures: 0, progress: undefined })
  expect(execute).toHaveBeenLastCalledWith('delete tasks', { query: 'ids:zip-task' })
})
