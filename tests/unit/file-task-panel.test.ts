import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import { registerUploadItems, uploadBatches } from '@/lib/upload/batch-progress'
import type { IUploadItem } from '@/stores/temp'
import { useUploadList } from '@/views/uploads/upload-list'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() }))
const main = reactive({ quick: '' })
vi.mock('@/stores/main', () => ({ useMainStore: () => main }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ uploads: [] }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => 'test', gqlFetchOp: mocks.fetch }))
vi.mock('@/lib/api/mutation', () => ({ deleteFileTasksGQL: 'deleteFileTasks' }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: mocks.subscribe } }))
vi.mock('@/lib/upload/upload-queue', () => ({ addUploadTask: vi.fn(), removeUploadsByBatch: vi.fn() }))

it('shows file tasks alongside uploads only in the active task panel', async () => {
  const scope = effectScope()
  mocks.subscribe.mockReturnValue(mocks.unsubscribe)
  const running = { id: 'moving', type: 'MOVE', status: 'RUNNING', error: '', completedPaths: [] }
  const completed = { id: 'restored', type: 'RESTORE', status: 'DONE', error: '', completedPaths: ['/trash/demo'] }
  registerUploadItems([{ id: "uploading", batchId: "uploading", size: 10, status: "uploading" } as IUploadItem])
  const { visibleTasks, chooseFilterType } = scope.run(useUploadList)!
  try {
    expect(mocks.fetch).not.toHaveBeenCalled()
    main.quick = 'upload'
    await nextTick()
    const snapshot = mocks.subscribe.mock.calls[0][1]
    snapshot([running, completed])
    await nextTick()
    expect(visibleTasks.value.map(row => row.kind)).toEqual(['upload_batch', 'file_task'])
    chooseFilterType('completed')
    expect(visibleTasks.value.map(row => row.id)).toEqual(['restored'])
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.subscribe).toHaveBeenCalledWith('fileTasksChanged', expect.any(Function))
    snapshot([{ ...running, status: 'ERROR', error: 'fixture' }, completed])
    expect(visibleTasks.value.map(row => row.id)).toEqual(['moving', 'restored'])
    main.quick = ''
    await nextTick()
    expect(mocks.unsubscribe).toHaveBeenCalledOnce()
    expect(visibleTasks.value).toEqual([])
    expect(uploadBatches.size).toBe(1)
  } finally {
    scope.stop()
    uploadBatches.clear()
  }
})

it('removes only the selected finished record after success, without another query', async () => {
  vi.clearAllMocks()
  const scope = effectScope()
  const first = { id: 'first', type: 'MOVE', status: 'DONE', error: '', completedPaths: [] }
  const second = { ...first, id: 'second' }
  main.quick = 'upload'
  const { visibleTasks, chooseFilterType, removeFileTask } = scope.run(useUploadList)!
  try {
    chooseFilterType('completed')
    const snapshot = mocks.subscribe.mock.calls[0][1]
    snapshot([first, second])
    expect(visibleTasks.value.map(row => row.id)).toEqual(['first', 'second'])
    mocks.fetch.mockResolvedValueOnce({ data: { deleteFileTasks: false } })
    await removeFileTask('first')
    expect(visibleTasks.value.map(row => row.id)).toEqual(['first', 'second'])
    mocks.fetch.mockResolvedValueOnce({ data: { deleteFileTasks: true } })
    await removeFileTask('first')
    snapshot([second])
    expect(visibleTasks.value.map(row => row.id)).toEqual(['second'])
    expect(mocks.fetch.mock.calls).toEqual([
      ['deleteFileTasksGQL', 'deleteFileTasks', { query: 'ids:first' }],
      ['deleteFileTasksGQL', 'deleteFileTasks', { query: 'ids:first' }],
    ])
  } finally {
    scope.stop()
    main.quick = ''
  }
})


it('clears successful records and uploads without removing failed or active work', async () => {
  vi.clearAllMocks()
  const scope = effectScope()
  const done = { id: 'done', type: 'COPY', status: 'DONE', error: '', completedPaths: [] }
  const failed = { ...done, id: 'failed', status: 'ERROR', error: 'fixture' }
  const running = { ...done, id: 'running', status: 'RUNNING', createdAt: new Date(Date.now() + 3_600_000).toISOString() }
  registerUploadItems([
    { id: 'uploaded', batchId: 'uploaded', size: 10, status: 'done' },
    { id: 'upload-error', batchId: 'upload-error', size: 10, status: 'error' },
    { id: 'uploading', batchId: 'uploading', size: 10, status: 'uploading' },
  ] as IUploadItem[])
  main.quick = 'upload'
  const panel = scope.run(useUploadList)!
  try {
    const snapshot = mocks.subscribe.mock.calls[0][1]
    snapshot([done, failed, running])
    expect(panel.canClearCompleted.value).toBe(false)
    panel.chooseFilterType('completed')
    expect(panel.canClearCompleted.value).toBe(true)
    mocks.fetch.mockResolvedValueOnce({ data: { deleteFileTasks: true } })
    await panel.clearCompleted()
    snapshot([failed, running])
    expect(mocks.fetch).toHaveBeenLastCalledWith('deleteFileTasksGQL', 'deleteFileTasks', { query: 'status:DONE' })
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['failed'])
    expect(panel.canClearCompleted.value).toBe(false)
    panel.chooseFilterType('in_progress')
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['running', 'uploading', 'upload-error'])
  } finally {
    scope.stop()
    main.quick = ''
    uploadBatches.clear()
  }
})

it('returns to active downloads and clears successful batches without clearing retries', async () => {
  const { downloadBatches } = await import('@/lib/transfer-progress')
  const scope = effectScope()
  const panel = scope.run(useUploadList)!
  try {
    panel.chooseFilterType('completed')
    for (const id of ['first', 'second']) {
      downloadBatches.set(id, {
        id, target: { kind: 'LOCAL' }, directory: '/downloads', label: 'files', totalFiles: 1,
        controls: new Set(), paused: false, totalBytes: 40, bytes: 0, done: 0, active: new Map(), failedItems: [],
      })
    }
    await nextTick()
    expect(panel.filterType.value).toBe('in_progress')
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['second', 'first'])
    downloadBatches.get('first')!.done = 1
    downloadBatches.get('second')!.failedItems.push({ id: 0, source: { path: '/fixture' }, name: 'fixture', bytes: 0, size: 40, error: 'fixture' })
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['second'])
    panel.chooseFilterType('completed')
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['first'])
    await panel.clearCompleted()
    expect([...downloadBatches.keys()]).toEqual(['second'])
  } finally {
    scope.stop()
    downloadBatches.clear()
  }
})
