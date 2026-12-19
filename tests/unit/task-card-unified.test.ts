import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { downloadBatches, type DownloadBatch } from '@/lib/transfer-progress'
import TransferTaskItem from '@/components/TransferTaskItem.vue'
import TransferProgress from '@/components/TransferProgress.vue'
import TransferFailedList from '@/components/TransferFailedList.vue'
import FileTaskRow from '@/views/uploads/FileTaskRow.vue'
import RawDataPopup from '@/components/RawDataPopup.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VCircularProgress from "@/components/base/VCircularProgress.vue"
import VIconButton from '@/components/base/VIconButton.vue'
import TaskCard from '@/components/TaskCard.vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, count?: number) => count == null ? key : key + ':' + count }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { developerMode: false, debug: false } }) }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/lib/download-dir', () => ({ revealInFolder: vi.fn() }))
vi.mock('@/lib/download-batch', () => ({ controlDownloads: vi.fn(), retryDownloads: vi.fn() }))
vi.mock('@/lib/upload/batch', () => ({ batchStatsFromProgress: () => ({ status: 'done' }), removeUploadHistory: vi.fn() }))
vi.mock('@/lib/upload/batch-progress', () => ({ setUploadPausing: vi.fn() }))
vi.mock('@/lib/upload/upload-queue', () => ({
  pauseUploadsByBatch: vi.fn(() => []), resumeUploadsByBatch: vi.fn(), retryUploadsByBatch: vi.fn(), retryUploadTask: vi.fn(),
}))

clientTemplate(TransferTaskItem, 'src/components/TransferTaskItem.vue')
clientTemplate(TransferProgress, 'src/components/TransferProgress.vue')
clientTemplate(TransferFailedList, 'src/components/TransferFailedList.vue')
clientTemplate(TaskCard, 'src/components/TaskCard.vue')
clientTemplate(FileTaskRow, 'src/views/uploads/FileTaskRow.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
clientTemplate(RawDataPopup, 'src/components/RawDataPopup.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
clientTemplate(VCircularProgress, 'src/components/base/VCircularProgress.vue')

beforeEach(() => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
})
afterEach(() => {
  downloadBatches.clear()
  vi.unstubAllGlobals()
})

function batch(overrides: Partial<DownloadBatch>): DownloadBatch {
  return {
    id: 'b', kind: 'native', directory: '/downloads', label: 'files', controls: new Set(), paused: false,
    totalFiles: 1, totalBytes: 40, bytes: 40, done: 1, active: new Map(), failedItems: [],
    createdAt: 1, updatedAt: 1, ...overrides,
  }
}

const stubs = { VIconButton: { render() { return h('button', { 'aria-label': this.$attrs['aria-label'] }) } } }

it.each([
  ['download', batch({ name: 'download.zip' })],
  ['upload', { ...batch({}), uploadedBytes: 40, createdAt: '' } as any],
])('renders a finished %s as the shared rounded task card', async (_kind, value) => {
  const view = renderView(TransferTaskItem, { batchId: 'b', batch: value }, stubs)
  try {
    await nextTick()
    const card = nodes(view.root).find(node => node.tag === 'article')!
    expect(String(card.props.class)).toContain('transfer-task')
    expect(nodes(card).some(node => String(node.props.class).split(' ').includes('heading'))).toBe(true)
    expect(nodes(card).some(node => node.props.class === 'title')).toBe(true)
  } finally { view.unmount() }
})

it.each(['DONE', 'RUNNING', 'ERROR'])('renders a %s file operation with the same card shell, heading and action line', status => {
  const task = { id: 'task', type: 'MOVE', status, error: status === 'ERROR' ? 'boom' : '', sourcePaths: ['/a/Docs/note.txt'], completedPaths: ['/a/Docs/note.txt'] }
  const view = renderView(FileTaskRow, { task, volumes: [], removeTask: vi.fn() }, { VCircularProgress })
  try {
    const card = nodes(view.root).find(node => node.tag === 'article')!
    expect(card.props.class).toBe('transfer-task file-task')
    const heading = nodes(card).find(node => String(node.props.class).split(' ').includes('heading'))!
    expect(nodes(heading).find(node => node.props.class === 'title')?.props.title).toBe('note.txt')
    expect(nodes(card).some(node => node.props.class === 'line')).toBe(true)
    expect(nodes(card).some(node => node.tag === 'li')).toBe(false)
    const remove = nodes(card).some(node => node.tag === 'button' && node.props['aria-label'] === 'remove')
    expect(remove).toBe(status !== 'RUNNING')
  } finally { view.unmount() }
})

it('renders transfer items and file operation rows through the shared TaskCard component without new stylesheets', async () => {
  const { readFileSync } = await import('node:fs')
  const { execSync } = await import('node:child_process')
  for (const file of ['src/components/TransferTaskItem.vue', 'src/views/uploads/FileTaskRow.vue']) {
    const source = readFileSync(file, 'utf8')
    expect(source).toContain('<TaskCard')
    expect(source).not.toContain('.transfer-task')
  }
  const card = readFileSync('src/components/TaskCard.vue', 'utf8')
  expect(card).toContain('background: var(--md-sys-color-surface-container-low);')
  expect(card).toContain('margin: 0 16px 8px;')
  expect(card).not.toContain('&.transfer-upload { background')
  // No separate task item stylesheet remains, and nothing references it.
  const { existsSync } = await import('node:fs')
  expect(existsSync('src/styles/task-item.scss')).toBe(false)
  expect(execSync("grep -rl 'task-item' src || true", { encoding: 'utf8' })).toBe('')
})
