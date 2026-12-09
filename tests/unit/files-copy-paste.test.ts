import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { IFile } from '@/lib/file'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/query', () => ({ initQuery: vi.fn(), favoriteFoldersGQL: '' }))
vi.mock('@/lib/api/file', () => ({ getFileName: (path: string) => path.split('/').at(-1) }))
vi.mock('@/lib/api/api', () => ({ getApiBaseUrl: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: vi.fn(), GqlError: class extends Error {} }))
import { gqlFetch } from '@/lib/api/gql-client'
import toast from '@/components/toaster'
import { useCopyPaste, useFileLightbox, useRename } from '@/hooks/files'
import type { ISource } from '@/components/lightbox/types'
const opened = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: (sources: { value: ISource[] }) => ({
  open: (index: number) => opened(sources.value, index),
}) }))

const sources = [{ id: 'one', path: '/source/one', name: 'one' }, { id: 'two', path: '/source/two', name: 'two' }] as IFile[]
function fixture(move = false) {
  const items = ref([...sources])
  const selection = ref<IFile[]>([])
  const refreshFiles = vi.fn()
  const view = useCopyPaste(items, ref(false), selection, refreshFiles)
  if (move) view.cut(sources.map(file => file.id))
  else view.copy(sources.map(file => file.id))
  items.value = [{ id: 'neighbor', path: '/destination/neighbor', name: 'neighbor' } as IFile]
  return { view, items, selection, refreshFiles }
}
beforeEach(() => { vi.mocked(gqlFetch).mockReset(); vi.mocked(toast).mockReset() })

it.each([false, true])('submits the whole selection once and waits for %s completion before clearing it', async move => {
  const f = fixture(move)
  let finish!: (value: any) => void
  vi.mocked(gqlFetch).mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const completed = f.view.paste('/destination')
  try {
    expect(gqlFetch).toHaveBeenCalledTimes(1)
    const [document, variables] = vi.mocked(gqlFetch).mock.calls[0]!
    expect(document).toContain(move ? 'moveFiles' : 'copyFiles')
    expect(variables).toEqual({ src: sources.map(file => file.path), dst: '/destination' })
    expect(f.view.loading.value).toBe(true)
    expect(f.selection.value).toHaveLength(2)
    expect(f.refreshFiles).not.toHaveBeenCalled()
  } finally { finish({ data: { [move ? 'moveFiles' : 'copyFiles']: { status: 'DONE', error: '', completedPaths: sources.map(file => file.path) } } }); await completed }
  expect(f.selection.value).toEqual([])
  expect(f.items.value.map(file => file.id)).toEqual(['neighbor'])
  expect(f.view.loading.value).toBe(false)
  expect(f.refreshFiles).toHaveBeenCalledTimes(1)
})

it.each(['task', 'graphql', 'transport'])('retains the selection and refreshes actual state on %s failure', async mode => {
  const f = fixture(true)
  if (mode === 'transport') vi.mocked(gqlFetch).mockRejectedValue(new Error('connection lost'))
  else vi.mocked(gqlFetch).mockResolvedValue(mode === 'task' ? { data: { moveFiles: { status: 'ERROR', error: 'write refused', completedPaths: [] } } } : { errors: [{ message: 'missing source' }] })
  await f.view.paste('/destination')
  expect(f.selection.value.map(file => file.id)).toEqual(['one', 'two'])
  expect(f.items.value.map(file => file.id)).toEqual(['neighbor'])
  expect(f.refreshFiles).toHaveBeenCalledTimes(1)
  if (mode === 'task') expect(toast).toHaveBeenCalledExactlyOnceWith('write refused')
})

it('leaves a newer clipboard selection intact when an earlier paste completes', async () => {
  const f = fixture()
  let finish!: (value: any) => void
  vi.mocked(gqlFetch).mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const completed = f.view.paste('/destination')
  f.view.copy(['neighbor'])
  finish({ data: { copyFiles: { status: 'DONE', error: '', completedPaths: sources.map(file => file.path) } } })
  await completed
  expect(f.selection.value.map(file => file.id)).toEqual(['neighbor'])
})

it('keeps an empty clipboard as a no-op', async () => {
  const f = fixture()
  f.selection.value = []
  await f.view.paste('/destination')
  expect(gqlFetch).not.toHaveBeenCalled()
  expect(f.refreshFiles).not.toHaveBeenCalled()
})


it('keeps each preview source attached to its own file and modification timestamp', () => {
  const files = [
    { id: 'selected', name: 'selected.jpg', path: '/selected.jpg', isDir: false, size: 16044, updatedAt: '2026-01-01T00:00:00.001Z' },
    { id: 'neighbor', name: 'neighbor.mp4', path: '/neighbor.mp4', isDir: false, size: 33, updatedAt: '2026-01-01T00:00:00.002Z' },
  ] as IFile[]
  useFileLightbox(ref([...files, { ...files[0]!, name: 'audio.wav' }]))(files[0]!)
  const [previews, index] = opened.mock.lastCall!
  expect(previews.map((item: ISource) => ({ path: item.path, updatedAt: item.updatedAt, itemPath: item.data.path }))).toEqual(
    files.map(item => ({ path: item.path, updatedAt: item.updatedAt, itemPath: item.path })),
  )
  expect(index).toBe(0)
})

it.each([null, '/source/renamed.txt'])('accepts successful rename paths and rejects null results (%s)', async result => {
  const refresh = vi.fn()
  const view = useRename(refresh)
  vi.mocked(gqlFetch).mockResolvedValue({ data: { renameFile: result } })
  await view.renameMutation().mutate({ path: '/source/one', name: 'renamed.txt' })
  expect(view.renameDone('renamed.txt')).toBe(result !== null)
  if (result) {
    expect(refresh).toHaveBeenCalledOnce()
    expect(toast).not.toHaveBeenCalled()
  } else {
    expect(refresh).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledExactlyOnceWith('rename_failed', 'error')
  }
})

it('creates and pastes directly under a drive root without an extra separator', async () => {
  const { useCreateDir } = await import('@/hooks/files')
  const create = useCreateDir(ref(null), ref([]))
  create.createPath.value = 'D:\\'
  expect(create.createVariables('Reports')).toEqual({ path: 'D:\\Reports' })
  const f = fixture()
  vi.mocked(gqlFetch).mockResolvedValue({ data: { copyFiles: { status: 'DONE', completedPaths: sources.map(file => file.path) } } })
  await f.view.paste('D:\\')
  expect(vi.mocked(gqlFetch).mock.calls[0][1]).toMatchObject({ src: sources.map(file => file.path), dst: 'D:\\' })
})
