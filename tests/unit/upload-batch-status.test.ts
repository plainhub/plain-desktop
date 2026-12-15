import { useUploadList } from '@/views/uploads/upload-list'
import { createSSRApp, reactive, effectScope, nextTick } from 'vue'
import { renderToString } from '@vue/server-renderer'
import * as i18n from 'vue-i18n'
import { createI18n } from 'vue-i18n'
import { expect, it, vi } from 'vitest'
import TransferTaskItem from '@/components/TransferTaskItem.vue'
import { registerUploadItems, removeUploadBatch, uploadBatches } from '@/lib/upload/batch-progress'
import { addUploadTaskAndWait, pauseUploadsByBatch, removeUploadsByBatch, resumeUploadsByBatch } from '@/lib/upload/upload-queue'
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

function renderBatch() {
  const app = createSSRApp(TransferTaskItem, { batchId, batch: uploadBatches.get(batchId)! })
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } }))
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
