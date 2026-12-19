import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import { registerUploadItems, uploadBatches } from '@/lib/upload/batch-progress'
import { downloadBatches, type DownloadBatch } from '@/lib/transfer-progress'
import type { IUploadItem } from '@/stores/temp'
import { useUploadList } from '@/views/uploads/upload-list'

const mocks = vi.hoisted(() => ({ subscribe: vi.fn() }))
const main = reactive({ quick: '' })
vi.mock('@/stores/main', () => ({ useMainStore: () => main }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ uploads: [] }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => 'test', gqlFetchOp: vi.fn() }))
vi.mock('@/lib/api/mutation', () => ({ deleteFileTasksGQL: 'deleteFileTasks' }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: mocks.subscribe } }))
vi.mock('@/lib/upload/upload-queue', () => ({ addUploadTask: vi.fn(), removeUploadsByBatch: vi.fn() }))

// uploads stamp updatedAt with the real clock, so anchor test times after "now".
let clock = Date.now() + 3_600_000
const tickTime = () => (clock += 1000)
const iso = (ms: number) => new Date(ms).toISOString()

function download(id: string, _offset: number, done: number): DownloadBatch {
  return {
    id, kind: 'native', directory: '/downloads', label: 'files', controls: new Set(), paused: false,
    totalFiles: 1, totalBytes: 10, bytes: 0, done, active: new Map(), failedItems: [], createdAt: clock, updatedAt: clock,
  }
}

/** Advances the test clock, then creates a download stamped with it. */
function laterDownload(id: string, done: number) {
  tickTime()
  return download(id, 0, done)
}

function fileTask(id: string, status: string, createdAt?: string) {
  return { id, type: 'MOVE', status, error: '', sourcePaths: ['/a'], completedPaths: [], createdAt }
}

function upload(id: string, status: string) {
  // Upload batches stamp updatedAt with the real clock; restamp them on the test timeline.
  tickTime()
  registerUploadItems([{ id, batchId: id, size: 10, status, createdAt: iso(clock) } as IUploadItem])
  uploadBatches.get(id)!.updatedAt = clock
}

const tick = () => new Promise(resolve => setTimeout(resolve, 2))

beforeEach(() => {
  mocks.subscribe.mockReturnValue(vi.fn())
  main.quick = 'upload'
})
afterEach(async () => {
  main.quick = ''
  uploadBatches.clear()
  downloadBatches.clear()
  await nextTick()
})

it('merges active downloads, uploads and file operations newest-first in the in-progress tab', async () => {
  const scope = effectScope()
  const panel = scope.run(useUploadList)!
  try {
    await tick()
    downloadBatches.set('dl-old', laterDownload('dl-old', 0))
    await tick()
    upload('up-mid', 'uploading')
    await tick()
    const snapshot = mocks.subscribe.mock.calls.at(-1)![1]
    snapshot([])
    await tick()
    tickTime()
    snapshot([fileTask('move-new', 'RUNNING', iso(clock))])
    await tick()
    downloadBatches.set('dl-newest', laterDownload('dl-newest', 0))
    await nextTick()
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['dl-newest', 'move-new', 'up-mid', 'dl-old'])
  } finally { scope.stop() }
})

it('merges completed downloads, uploads and file operations newest-first in the completed tab', async () => {
  const scope = effectScope()
  const panel = scope.run(useUploadList)!
  try {
    await tick()
    const snapshot = mocks.subscribe.mock.calls.at(-1)![1]
    snapshot([])
    await tick()
    downloadBatches.set('dl-done-1', laterDownload('dl-done-1', 1))
    await tick()
    upload('up-done', 'done')
    await tick()
    tickTime()
    snapshot([fileTask('copy-done', 'DONE', iso(clock))])
    await tick()
    downloadBatches.set('dl-done-2', laterDownload('dl-done-2', 1))
    await nextTick()
    panel.chooseFilterType('completed')
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['dl-done-2', 'copy-done', 'up-done', 'dl-done-1'])
  } finally { scope.stop() }
})

it('moves a download to the top of completed when it finishes after a newer one started', async () => {
  const scope = effectScope()
  const panel = scope.run(useUploadList)!
  try {
    const older = laterDownload('older', 0)
    downloadBatches.set('older', older)
    await tick()
    downloadBatches.set('newer', laterDownload('newer', 1))
    await tick()
    older.done = 1
    older.updatedAt = tickTime()
    panel.chooseFilterType('completed')
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['older', 'newer'])
  } finally { scope.stop() }
})

it('orders file operations by their server createdAt rather than the snapshot order, in both tabs', async () => {
  const scope = effectScope()
  const panel = scope.run(useUploadList)!
  try {
    const snapshot = mocks.subscribe.mock.calls.at(-1)![1]
    // Server snapshot order is newest-updated first, which can differ from creation order.
    snapshot([
      fileTask('created-first', 'RUNNING', '2026-12-19T10:00:00.000Z'),
      fileTask('created-last', 'RUNNING', '2026-12-19T12:00:00.000Z'),
      fileTask('created-middle', 'QUEUED', '2026-12-19T11:00:00.000Z'),
      fileTask('no-created-at', 'RUNNING'),
      fileTask('done-older', 'DONE', '2026-12-18T10:00:00.000Z'),
      fileTask('done-newer', 'ERROR', '2026-12-18T11:00:00.000Z'),
    ])
    await nextTick()
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['created-last', 'created-middle', 'created-first', 'no-created-at'])
    panel.chooseFilterType('completed')
    expect(panel.visibleTasks.value.map(row => row.id)).toEqual(['done-newer', 'done-older'])
  } finally { scope.stop() }
})
