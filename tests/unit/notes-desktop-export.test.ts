import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { downloadBatches } from '@/lib/transfer-progress'
import { retryDownloads, controlDownloads } from '@/lib/download-batch'
import { useNotesActions } from '@/views/notes/hooks/useNotesActions'

const { execute, invoke, toast, toastWithAction } = vi.hoisted(() => ({ execute: vi.fn(), invoke: vi.fn(), toast: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@tauri-apps/api/core', async original => ({ ...await original<typeof import('@tauri-apps/api/core')>(), invoke }))
vi.mock('@/lib/api/api', () => ({}))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => execute }))
vi.mock('@/lib/api/mutation', () => ({ initMutation: () => ({ onDone: vi.fn() }), deleteNotesGQL: '', deleteNoteGQL: '' }))
vi.mock('@/lib/api/query', () => ({ exportNotesGQL: '' }))
vi.mock('@/hooks/list', () => ({ useDelete: () => ({}) }))
vi.mock('@/hooks/notes', () => ({ useNotesRestore: () => ({}), useNotesTrash: () => ({}) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/plugins/router', () => ({ default: {} }))
vi.mock('@/components/toaster', () => ({ default: toast, toastWithAction }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/plugins/i18n', () => ({ i18n: { global: { t: (key: string) => key } } }))

afterEach(() => {
  downloadBatches.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function setup() {
  vi.stubGlobal('__IS_TAURI__', true)
  execute.mockResolvedValue({ data: { exportNotes: JSON.stringify([{ title: 'Example', content: 'Body' }]) } })
  invoke.mockResolvedValue('/downloads/notes (1).zip')
  const selectedIds = ref(['one'])
  const actions = useNotesActions({
    items: ref([]), selectedIds, realAllChecked: ref(false),
    q: ref(''), total: ref(1), clearSelection: vi.fn(), fetch: vi.fn(),
  })
  return { selectedIds, ...actions }
}

it('records the numbered output path and exact ZIP size without a toast', async () => {
  await setup().exportNotes()
  expect(invoke).toHaveBeenCalledExactlyOnceWith('save_blob_to_download_dir', expect.any(Uint8Array), { headers: { 'x-file-name': 'notes.zip' } })
  const bytes = Buffer.from(invoke.mock.calls[0][1])
  expect(bytes.includes('Example.md')).toBe(true)
  expect([...downloadBatches.values()]).toMatchObject([{ name: 'notes.zip', done: 1, bytes: bytes.length, totalBytes: bytes.length, directory: '/downloads', lastSavedPath: '/downloads/notes (1).zip' }])
  expect(toastWithAction).not.toHaveBeenCalled()
  expect(toast).not.toHaveBeenCalled()
})

it('retries a failed write with the original selection', async () => {
  const actions = setup()
  invoke.mockRejectedValueOnce(new Error('Write denied'))
  await actions.exportNotes()
  const [batch] = [...downloadBatches.values()]
  expect(batch.failedItems).toMatchObject([{ error: 'Write denied' }])
  actions.selectedIds.value = ['two']
  retryDownloads(batch)
  await vi.waitFor(() => expect(batch.done).toBe(1))
  expect(execute).toHaveBeenLastCalledWith('', { query: 'ids:one' })
  expect(batch.failedItems).toHaveLength(0)
  expect(toast).not.toHaveBeenCalled()
})

it('cancels before saving', async () => {
  const pending = setup().exportNotes()
  await controlDownloads([...downloadBatches.values()][0], 'cancel')
  await pending
  expect(invoke).not.toHaveBeenCalled()
  expect(downloadBatches.size).toBe(0)
})
