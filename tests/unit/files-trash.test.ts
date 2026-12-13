import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IFile } from '@/lib/file'
import { FILE_TRASH_COLLAPSE_MS, useFilesTrash } from '@/views/files/hooks/useFilesTrash'

vi.mock('@/components/toaster', () => ({ default: vi.fn() }))

const files = [{ id: 'one', path: '/files/one', name: 'one' }, { id: 'two', path: '/files/two', name: 'two' }] as IFile[]
const fixture = () => {
  const mutate = vi.fn()
  const onDeleted = vi.fn()
  const refresh = vi.fn()
  return { mutate, onDeleted, refresh, ...useFilesTrash({ t: (key) => key, mutate, onDeleted, refresh }) }
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

it('sends all selected paths once and removes rows after successful completion', async () => {
  const view = fixture()
  view.mutate.mockResolvedValue({ data: { trashFiles: { status: 'DONE', completedPaths: files.map(file => file.path) } } })
  await view.startTrash(files, { bulk: true })
  expect(view.mutate).toHaveBeenCalledExactlyOnceWith({ paths: ['/files/one', '/files/two'] })
  expect(view.onDeleted).not.toHaveBeenCalled()
  expect(view.collapsingIds.value).toEqual(['one', 'two'])
  await vi.advanceTimersByTimeAsync(FILE_TRASH_COLLAPSE_MS)
  expect(view.onDeleted).toHaveBeenCalledExactlyOnceWith(files)
  expect(view.refresh).not.toHaveBeenCalled()
  expect(view.trashingIds.size).toBe(0)
  expect(view.collapsingIds.value).toEqual([])
})

it('refreshes actual state on a GraphQL failure without removing every selected row', async () => {
  const view = fixture()
  view.mutate.mockResolvedValue(undefined)
  await view.startTrash(files, { bulk: true })
  expect(view.refresh).toHaveBeenCalledTimes(1)
  expect(view.onDeleted).not.toHaveBeenCalled()
  expect(view.trashingIds.size).toBe(0)
  expect(view.collapsingIds.value).toEqual([])
  expect(view.bulkTrashing.value).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('refreshes after a transport failure whose physical effects are unknown', async () => {
  const view = fixture()
  view.mutate.mockRejectedValue(new Error('connection lost'))
  await view.startTrash(files)
  expect(view.refresh).toHaveBeenCalledTimes(1)
  expect(view.onDeleted).not.toHaveBeenCalled()
  expect(view.trashingIds.size).toBe(0)
})

it('keeps the bulk move busy when a separate row move finishes first', async () => {
  const view = fixture()
  let finishBulk!: (result: unknown) => void
  view.mutate.mockResolvedValueOnce({ data: { trashFiles: { status: 'DONE', completedPaths: [files[0].path] } } })
    .mockReturnValueOnce(new Promise(resolve => { finishBulk = resolve }))
  const single = view.startTrash([files[0]])
  const bulk = view.startTrash([files[1]], { bulk: true })
  expect(view.trashingIds.get('one')).toBe('row')
  expect(view.trashingIds.get('two')).toBe('bulk')
  await single
  expect(view.bulkTrashing.value).toBe(true)
  finishBulk({ data: { trashFiles: { status: 'DONE', completedPaths: [files[1].path] } } })
  await bulk
  expect(view.bulkTrashing.value).toBe(false)
})

it('does not request deletion or refresh for an empty selection', async () => {
  const view = fixture()
  await view.startTrash([], { bulk: true })
  expect(view.mutate).not.toHaveBeenCalled()
  expect(view.refresh).not.toHaveBeenCalled()
  expect(view.bulkTrashing.value).toBe(false)
})
