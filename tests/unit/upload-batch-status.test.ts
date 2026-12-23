import { useUploadList } from '@/views/uploads/upload-list'
import { createSSRApp, reactive, effectScope, nextTick } from 'vue'
import { renderToString } from '@vue/server-renderer'
import * as i18n from 'vue-i18n'
import { createI18n } from 'vue-i18n'
import { expect, it, vi } from 'vitest'
import type { DownloadBatch, TransferBatch } from '@/lib/transfer-progress'
import TransferTaskItem from '@/components/TransferTaskItem.vue'
import { registerUploadItems, removeUploadBatch, uploadBatches } from '@/lib/upload/batch-progress'
import { addUploadTask, removeUpload, addUploadTaskAndWait, pauseUploadsByBatch, removeUploadsByBatch, resumeUploadsByBatch } from '@/lib/upload/upload-queue'
import enUS from '@/locales/en-US'
import zhCN from '@/locales/zh-CN'
import type { IUploadItem } from '@/stores/temp'

vi.mock('vue-i18n', { spy: true })
const { upload } = vi.hoisted(() => ({ upload: vi.fn() }))
vi.mock('@/lib/upload/upload', () => ({ upload, discardUploadChunks: vi.fn() }))
vi.mock('@/lib/upload/context', () => ({ getUploadContext: vi.fn(), cancelUploadOperations: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
const temp = reactive({ uploads: [] as IUploadItem[] })
vi.mock('@/stores/temp', () => ({ useTempStore: () => temp }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ quick: '' }) }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => 'test' }))
vi.mock('@/lib/api/mutation', () => ({ deleteFileTasksGQL: 'deleteFileTasks' }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {} }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))

const batchId = 'batch'

function makeItem(id: string): IUploadItem {
  const file = new File(['fixture'], `${id}.txt`)
  return { id, batchId, file, fileName: file.name, dir: '/fixtures', status: 'created', uploadedSize: 0, error: '' }
}

function renderBatch(batch: TransferBatch = uploadBatches.get(batchId)!, locale = 'zh-CN') {
  const app = createSSRApp(TransferTaskItem, { batchId, batch })
  app.use(createI18n({ legacy: false, locale, messages: { 'en-US': enUS, 'zh-CN': zhCN } }))
  app.component('VIconButton', { template: '<button><slot /></button>' })
  app.directive('tooltip', {})
  return renderToString(app)
}

it('shows a partially completed upload batch as paused, then completes on resume', async () => {
  vi.stubGlobal('window', new EventTarget())
  const first = makeItem('first')
  const second = makeItem('second')
  const interrupted = Promise.withResolvers<void>()
  upload.mockResolvedValueOnce(undefined).mockReturnValueOnce(interrupted.promise).mockResolvedValueOnce(undefined)
  registerUploadItems([first, second])

  try {
    const firstDone = addUploadTaskAndWait(first, false)
    const secondDone = addUploadTaskAndWait(second, false)
    void secondDone.catch(() => undefined)
    await firstDone
    expect(await renderBatch()).toContain('上传中')

    expect(pauseUploadsByBatch(batchId)).toEqual([second])
    interrupted.resolve()
    const pausedCard = await renderBatch()
    expect(pausedCard).toContain('resume-btn')
    expect(pausedCard).toContain('已暂停')

    resumeUploadsByBatch(batchId)
    await secondDone
    const completedCard = await renderBatch()
    expect(completedCard).toContain('已上传')
    expect(completedCard).not.toContain('resume-btn')
    expect(completedCard).not.toContain('在文件夹中显示')
    expect(upload.mock.calls.map(([item]) => item.id)).toEqual([first.id, second.id, second.id])
  } finally {
    interrupted.resolve()
    removeUploadsByBatch(batchId)
    removeUploadBatch(batchId)
    vi.unstubAllGlobals()
  }
})

it('shows only running files in an upload batch before and after resume', async () => {
  vi.stubGlobal('window', new EventTarget())
  const scope = effectScope()
  upload.mockReturnValue(new Promise(() => {}))
  try {
    vi.mocked(i18n.useI18n).mockReturnValueOnce(createI18n({ legacy: false }).global)
    scope.run(useUploadList)
    temp.uploads = Array.from({ length: 6 }, (_, i) => makeItem(String(i)))
    await nextTick()
    const batch = uploadBatches.get(batchId)!
    expect(batch.active.size).toBe(3)
    pauseUploadsByBatch(batchId)
    expect(batch.active.size).toBe(0)
    resumeUploadsByBatch(batchId)
    expect(batch.active.size).toBe(3)
    expect(batch.pending).toBe(3)
  } finally {
    vi.restoreAllMocks()
    scope.stop()
    removeUploadsByBatch(batchId)
    removeUploadBatch(batchId)
    vi.unstubAllGlobals()
  }
})

it.each([
  { name: 'videos.zip', totalFiles: 1 },
  { name: undefined, totalFiles: 200 },
])('shows one destination action only after all $totalFiles downloads finish', async ({ name, totalFiles }) => {
  const batch: DownloadBatch = {
    id: batchId, target: { kind: 'LOCAL' }, directory: '/downloads', label: 'videos', name, totalFiles,
    controls: new Set(), active: new Map(), failedItems: [], paused: false, bytes: 0, totalBytes: 100, done: 0,
  }
  const active = await renderBatch(batch)
  expect(active).toContain('aria-label="取消"')
  expect(active).toContain('close-rounded')
  expect(active).not.toContain('在文件夹中显示')

  batch.done = totalFiles
  batch.lastSavedPath = '/downloads/' + (name ?? 'last.mp4')
  const completed = await renderBatch(batch)
  expect(completed).toContain(`已下载 · ${name ?? '视频 (200)'}`)
  expect(await renderBatch(batch, 'en-US')).toContain(`Downloaded · ${name ?? 'Videos (200)'}`)
  expect(completed).toContain('aria-label="移除"')
  expect(completed).not.toContain('aria-label="取消"')
  expect(completed).toMatch(/<button[^>]*class="destination"[^>]*>.*folder-outline-rounded.*\/downloads.*?<\/button>/)
})

it('removes a canceled failure from transfer totals without changing its completed sibling', async () => {
  vi.stubGlobal('window', new EventTarget())
  const first = makeItem('saved')
  const second = makeItem('failed')
  upload.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ error: 'Permission denied' })
  registerUploadItems([first, second])
  try {
    await addUploadTaskAndWait(first, true)
    addUploadTask(second, true)
    await vi.waitFor(() => expect(second.status).toBe('error'))
    expect(removeUpload(second.id)).toBe(true)
    expect(uploadBatches.get(batchId)).toMatchObject({
      totalFiles: 1, totalBytes: first.file.size, done: 1, created: 0, failedItems: [],
    })
  } finally {
    removeUploadsByBatch(batchId)
    removeUploadBatch(batchId)
    vi.unstubAllGlobals()
  }
})
