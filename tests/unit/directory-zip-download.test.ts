import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, wait, write, browser, context } = vi.hoisted(() => ({
  execute: vi.fn(), wait: vi.fn(), write: vi.fn(), browser: vi.fn(), context: vi.fn(),
}))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => execute, getGraphqlContextKey: context }))
vi.mock('@/lib/api/file-tasks', () => ({ waitForFileTask: wait }))
vi.mock('@/lib/browser-download-directory', () => ({ writeBrowserDownload: write }))
vi.mock('@/lib/api/file', () => ({
  saveBrowserLink: browser,
  getFileId: (_: Uint8Array, path: string) => path,
  getFileUrl: (id: string) => `/fs?id=${id}&action=DOWNLOAD`,
}))
vi.mock('@/lib/api/mutation', () => ({ deleteFileTasksGQL: 'delete tasks' }))
import { transferIndicator, zipTasks } from '@/lib/transfer-progress'
import { downloadDirectoryZip } from '@/lib/directory-zip-download'

const key = new Uint8Array(32)
const receipt = { id: 'zip-task', status: 'QUEUED', error: '', completedPaths: [] }
const url = '/fs?id=cache://archives/zip-task.zip&action=DOWNLOAD'

beforeEach(() => {
  vi.resetAllMocks()
  context.mockReturnValue('device-a')
  execute.mockResolvedValueOnce({ data: { createZip: receipt } })
    .mockResolvedValue({ data: { deleteFileTasks: true } })
  wait.mockResolvedValue({ ...receipt, status: 'DONE' })
})

describe('web directory ZIP download', () => {
  it('cleans only the prepared task after the local write resolves', async () => {
    let saved!: (value: boolean) => void
    write.mockImplementation(() => new Promise<boolean>(resolve => { saved = resolve }))
    const pending = downloadDirectoryZip(key, '/photos', 'photos.zip')
    await vi.waitFor(() => expect(write).toHaveBeenCalledWith(url, 'photos.zip', expect.any(Function)))
    expect(zipTasks.get(receipt.id)?.status).toBe('SAVING')
    write.mock.calls[0][2]({ bytes: 4, total: 16 })
    expect(transferIndicator([], [...zipTasks.values()])).toEqual({ active: 1, failures: 0, progress: 25 })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[1]).toEqual({ paths: ['/photos'], target: 'cache://archives/' })
    saved(true)
    await pending
    expect(zipTasks.size).toBe(0)
    expect(execute).toHaveBeenLastCalledWith('delete tasks', { query: 'ids:zip-task' })
    expect(browser).not.toHaveBeenCalled()
  })

  it('does not confirm or delete an unobservable browser download', async () => {
    wait.mockImplementationOnce(async (task, progress) => {
      expect(zipTasks.get(task.id)?.status).toBe('QUEUED')
      progress('RUNNING')
      expect(transferIndicator([], [...zipTasks.values()])).toEqual({ active: 1, failures: 0, progress: undefined })
      return { ...task, status: 'DONE' }
    })
    write.mockResolvedValue(false)
    await downloadDirectoryZip(key, '/photos', 'photos.zip')
    expect(browser).toHaveBeenCalledWith(url, 'photos.zip')
    expect(zipTasks.size).toBe(0)
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('does not delete a file after an unsuccessful write', async () => {
    write.mockRejectedValue(new Error('write interrupted'))
    await expect(downloadDirectoryZip(key, '/photos', 'photos.zip')).rejects.toThrow('write interrupted')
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
