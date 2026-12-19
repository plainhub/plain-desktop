import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, wait, write, browser, context } = vi.hoisted(() => ({
  execute: vi.fn(), wait: vi.fn(), write: vi.fn(), browser: vi.fn(), context: vi.fn(),
}))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => execute, getGraphqlContextKey: context }))
vi.mock('@/lib/api/file-tasks', () => ({ waitForFileTask: wait }))
vi.mock('@/lib/browser-download-directory', () => ({ writeBrowserDownload: write }))
vi.mock('@/lib/api/file', () => ({
  download: browser,
  getFileId: (_: Uint8Array, path: string) => path,
  getFileUrl: (id: string) => `/fs?id=${id}&action=DOWNLOAD`,
}))
vi.mock('@/lib/api/mutation', () => ({ deleteFileTasksGQL: 'delete tasks' }))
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
    await vi.waitFor(() => expect(write).toHaveBeenCalledWith(url, 'photos.zip'))
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[1]).toEqual({ paths: ['/photos'], target: 'cache://archives/' })
    saved(true)
    await pending
    expect(execute).toHaveBeenLastCalledWith('delete tasks', { query: 'ids:zip-task' })
    expect(browser).not.toHaveBeenCalled()
  })

  it('does not confirm or delete an unobservable browser download', async () => {
    write.mockResolvedValue(false)
    await downloadDirectoryZip(key, '/photos', 'photos.zip')
    expect(browser).toHaveBeenCalledWith(url, 'photos.zip')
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
