import { beforeEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import type { IFile } from '@/lib/file'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/query', () => ({ initQuery: vi.fn(), favoriteFoldersGQL: '' }))
vi.mock('@/lib/api/file', () => ({ getFileName: (path: string) => path.split('/').at(-1) }))
vi.mock('@/lib/api/api', () => ({ getApiBaseUrl: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => target.context, gqlFetch: vi.fn(), GqlError: class extends Error {} }))
import { gqlFetch } from '@/lib/api/gql-client'
import toast from '@/components/toaster'
import { useFileLightbox, useRename } from '@/hooks/files'
import type { ISource } from '@/components/lightbox/types'
const opened = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: (sources: { value: ISource[] }) => ({
  open: (index: number) => opened(sources.value, index),
}) }))

import { renderView, flush } from '../helpers/vue-node-renderer'
import { useFileTransfer } from '@/views/files/hooks/useFileTransfer'
import type { IFileFilter } from '@/lib/interfaces'
const target = vi.hoisted(() => ({ prompt: vi.fn(), context: 'original' }))
vi.mock('@/components/modal', () => ({ promptModal: target.prompt }))
vi.mock('@/views/files/FileTransferModal.vue', () => ({ default: {} }))

const sources = [{ id: 'one', path: '/source/one', name: 'one', isDir: true }, { id: 'two', path: '/source/two', name: 'two' }] as IFile[]
function fixture() {
  const items = ref([...sources])
  const selection = ref(sources.map(file => file.id))
  const refreshFiles = vi.fn()
  let view!: ReturnType<typeof useFileTransfer>
  const page = renderView({ setup() {
    view = useFileTransfer(items, selection, () => { selection.value = [] }, { parent: '/source' } as IFileFilter, ref(true), refreshFiles)
    return () => h('div')
  } })
  return { view, selection, refreshFiles, page }
}
beforeEach(() => {
  vi.mocked(gqlFetch).mockReset()
  vi.mocked(toast).mockReset()
  target.context = 'original'
  target.prompt.mockReset().mockResolvedValue({ dstDir: '/destination' })
})

it.each(['copy', 'move'] as const)('opens a picker and submits one batch for %s', async action => {
  const f = fixture()
  let finish!: (value: any) => void
  vi.mocked(gqlFetch).mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const completed = action === 'copy' ? f.view.copyItems() : f.view.moveItems()
  await vi.dynamicImportSettled()
  expect(target.prompt.mock.calls[0][1]).toMatchObject({
    initialPath: '/source', action, files: sources,
  })
  await flush()
  expect(gqlFetch).toHaveBeenCalledTimes(1)
  const [document, variables] = vi.mocked(gqlFetch).mock.calls[0]!
  expect(document).toContain(action + 'Files')
  expect(variables).toEqual({ src: sources.map(file => file.path), dstDir: '/destination' })
  expect(f.selection.value).toHaveLength(2)
  expect(f.refreshFiles).not.toHaveBeenCalled()
  finish({ data: { [action + 'Files']: { status: 'DONE', error: '', completedPaths: sources.map(file => file.path) } } })
  await completed
  expect(f.selection.value).toEqual([])
  expect(f.refreshFiles).toHaveBeenCalledOnce()
  f.page.unmount()
})

it.each(['cancel', 'switch', 'leave', 'empty'])('skips submissions on %s', async mode => {
  const f = fixture()
  if (mode === 'cancel') target.prompt.mockResolvedValue(undefined)
  if (mode === 'empty') f.selection.value = []
  const request = f.view.moveItems()
  if (mode === 'switch') target.context = 'other'
  if (mode === 'leave') f.page.unmount()
  await request
  expect(gqlFetch).not.toHaveBeenCalled()
  if (mode !== 'empty') expect(f.selection.value).toHaveLength(2)
  if (mode !== 'leave') f.page.unmount()
})

it.each(['task', 'graphql', 'transport'])('handles %s failure for an individual move without clearing other rows', async mode => {
  const f = fixture()
  if (mode === 'transport') vi.mocked(gqlFetch).mockRejectedValue(new Error('connection lost'))
  else vi.mocked(gqlFetch).mockResolvedValue(mode === 'task' ? { data: { moveFiles: { status: 'ERROR', error: 'write refused', completedPaths: [] } } } : { errors: [{ message: 'missing source' }] })
  await f.view.moveItem(sources[0])
  expect(vi.mocked(gqlFetch).mock.calls[0][1]).toEqual({ src: ['/source/one'], dstDir: '/destination' })
  expect(f.selection.value).toEqual(['one', 'two'])
  if (mode === 'task') {
    expect(f.refreshFiles).toHaveBeenCalledOnce()
    expect(toast).toHaveBeenCalledExactlyOnceWith('write refused', 'error')
  }
  f.page.unmount()
})

it('duplicates next to the source without a picker', async () => {
  const f = fixture()
  vi.mocked(gqlFetch).mockResolvedValue({ data: { copyFiles: { status: 'DONE' } } })
  await f.view.duplicateItem(sources[0])
  expect(target.prompt).not.toHaveBeenCalled()
  expect(vi.mocked(gqlFetch).mock.calls[0][1]).toEqual({ src: ['/source/one'], dstDir: '/source' })
  f.page.unmount()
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

it('creates and copies directly under a drive root without an extra separator', async () => {
  const { useCreateDir } = await import('@/hooks/files')
  const create = useCreateDir(ref(null), ref([]))
  create.createPath.value = 'D:\\'
  expect(create.createVariables('Reports')).toEqual({ path: 'D:\\Reports' })
  const f = fixture()
  vi.mocked(gqlFetch).mockResolvedValue({ data: { copyFiles: { status: 'DONE', completedPaths: sources.map(file => file.path) } } })
  target.prompt.mockResolvedValue({ dstDir: 'D:\\' })
  await f.view.copyItems()
  f.page.unmount()
  expect(vi.mocked(gqlFetch).mock.calls[0][1]).toMatchObject({ src: sources.map(file => file.path), dstDir: 'D:\\' })
})

it('preserves a new selection while a previous batch starts', async () => {
  const f = fixture()
  let finish!: (value: unknown) => void
  vi.mocked(gqlFetch).mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const transfer = f.view.copyItems()
  await vi.dynamicImportSettled()
  await flush()
  f.selection.value = ['other']
  finish({ data: { copyFiles: { status: 'DONE', completedPaths: sources.map(file => file.path) } } })
  await transfer
  expect(f.selection.value).toEqual(['other'])
  f.page.unmount()
})

it.each(['copy', 'move'] as const)('includes the destination device with the %s directory', async action => {
  const f = fixture()
  target.prompt.mockResolvedValue({ dstDir: '/archive', dstPeerId: 'target' })
  vi.mocked(gqlFetch).mockResolvedValue({ data: { [action + 'Files']: { status: 'DONE' } } })
  await (action === 'copy' ? f.view.copyItem(sources[0]) : f.view.moveItem(sources[0]))
  const [document, variables] = vi.mocked(gqlFetch).mock.calls[0]
  expect(document).toContain('dstDir: $dstDir, dstPeerId: $dstPeerId')
  expect(variables).toEqual({ src: ['/source/one'], dstDir: '/archive', dstPeerId: 'target' })
  f.page.unmount()
})
