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
vi.mock('@/lib/api/gql-client', () => ({ gqlFetchOp: mocks.fetch }))
vi.mock('@/lib/api/query', () => ({ fileTasksGQL: 'fileTasks' }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: mocks.subscribe } }))
vi.mock('@/lib/upload/upload-queue', () => ({ addUploadTask: vi.fn() }))

it('shows file tasks alongside uploads only in the active task panel', async () => {
  const scope = effectScope()
  mocks.subscribe.mockReturnValue(mocks.unsubscribe)
  const running = { id: 'moving', type: 'MOVE', status: 'RUNNING', error: '', completedPaths: [] }
  const completed = { id: 'restored', type: 'RESTORE', status: 'DONE', error: '', completedPaths: ['/trash/demo'] }
  mocks.fetch.mockResolvedValue({ data: { fileTasks: [running, completed] } })
  registerUploadItems([{ id: "uploading", batchId: "uploading", size: 10, status: "uploading" } as IUploadItem])
  const { visibleTasks, chooseFilterType } = scope.run(useUploadList)!
  try {
    expect(mocks.fetch).not.toHaveBeenCalled()
    main.quick = 'upload'
    await nextTick()
    await nextTick()
    expect(visibleTasks.value.map(row => row.kind)).toEqual(['upload_batch', 'file_task'])
    chooseFilterType('completed')
    expect(visibleTasks.value.map(row => row.id)).toEqual(['restored'])
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith('fileTasksGQL', 'fileTasks', { offset: 0, limit: 100 })
    expect(mocks.subscribe).toHaveBeenCalledWith('contentChanged', expect.any(Function))
    const refresh = mocks.subscribe.mock.calls[0][1]
    mocks.fetch.mockResolvedValue({ data: { fileTasks: [{ ...running, status: 'ERROR', error: 'fixture' }, completed] } })
    await refresh()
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
