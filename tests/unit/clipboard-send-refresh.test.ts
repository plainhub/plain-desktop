import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useClipboardData } from '@/views/clipboard/clipboard'
import { deleteClipboardItemsGQL, setClipboardGQL } from '@/lib/api/mutation'
import { clipboardItemsGQL } from '@/lib/api/query'

const { gqlFetch, showActionError } = vi.hoisted(() => ({ gqlFetch: vi.fn(), showActionError: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: () => () => {} } }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError }))
vi.mock('@/stores/main', async () => {
  const { defineStore } = await import('pinia')
  return { useMainStore: defineStore('main', { state: () => ({ pageSize: 2 }) }) }
})
vi.mock('@/stores/temp', async () => {
  const { defineStore } = await import('pinia')
  return { useTempStore: defineStore('temp', { state: () => ({ app: { access: ['CLIPBOARD'] } }) }) }
})

const history = (id: string, count: number) => ({
  data: { clipboardItems: [{ id, text: id }], clipboardItemCount: count },
})
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  setActivePinia(undefined)
})

it('returns to page one and reloads rows and count after the phone saves the clipboard entry', async () => {
  const oldPage = Promise.withResolvers<ReturnType<typeof history>>()
  const sent = Promise.withResolvers<{ data: { setClipboard: boolean } }>()
  gqlFetch.mockResolvedValueOnce(history('first', 5)).mockReturnValueOnce(oldPage.promise)
    .mockReturnValueOnce(sent.promise).mockResolvedValueOnce(history('just sent', 6))
  const clipboard = scope.run(useClipboardData)!
  await Promise.resolve()
  clipboard.gotoPage(3)
  clipboard.clipText.value = 'just sent'
  const sending = clipboard.sendToPhone()
  expect(gqlFetch).toHaveBeenCalledTimes(3)
  expect(gqlFetch).toHaveBeenNthCalledWith(2, clipboardItemsGQL, { offset: 4, limit: 2, query: '' })
  expect(gqlFetch).toHaveBeenNthCalledWith(3, setClipboardGQL, { text: 'just sent' }, { dedupe: false })
  expect(clipboard.page.value).toBe(3)

  sent.resolve({ data: { setClipboard: true } })
  await sending
  expect(clipboard.page.value).toBe(1)
  expect(gqlFetch).toHaveBeenNthCalledWith(4, clipboardItemsGQL, { offset: 0, limit: 2, query: '' }, { fresh: true })
  expect(clipboard.items.value.map(item => item.id)).toEqual(['just sent'])
  expect(clipboard.total.value).toBe(6)
  expect(clipboard.clipText.value).toBe('')

  oldPage.resolve(history('stale', 5))
  await oldPage.promise
  expect(clipboard.items.value.map(item => item.id)).toEqual(['just sent'])
  expect(clipboard.total.value).toBe(6)
})

it.each([
  { data: { setClipboard: false } },
  { errors: [{ message: 'CLIPBOARD_SYNC_DISABLED' }] },
])('does not clear or reload when sending is unsuccessful: %j', async result => {
  gqlFetch.mockResolvedValueOnce(history('first', 5)).mockResolvedValueOnce(history('second page', 5))
    .mockResolvedValueOnce(result)
  const clipboard = scope.run(useClipboardData)!
  clipboard.gotoPage(2)
  clipboard.clipText.value = 'keep me'
  await clipboard.sendToPhone()
  expect(clipboard.clipText.value).toBe('keep me')
  expect(clipboard.page.value).toBe(2)
  expect(clipboard.items.value.map(item => item.id)).toEqual(['second page'])
  expect(gqlFetch).toHaveBeenCalledTimes(3)
})

it('leaves a newer draft intact and does not start a second write while sending', async () => {
  const sent = Promise.withResolvers<{ data: { setClipboard: boolean } }>()
  gqlFetch.mockResolvedValueOnce(history('first', 5)).mockReturnValueOnce(sent.promise)
    .mockResolvedValueOnce(history('previous draft', 6))
  const clipboard = scope.run(useClipboardData)!
  clipboard.clipText.value = 'previous draft'
  const sending = clipboard.sendToPhone()
  clipboard.clipText.value = 'next draft'
  clipboard.sendToPhone()
  expect(gqlFetch).toHaveBeenCalledTimes(2)

  sent.resolve({ data: { setClipboard: true } })
  await sending
  expect(clipboard.clipText.value).toBe('next draft')
  expect(clipboard.items.value.map(item => item.id)).toEqual(['previous draft'])
})

it('clears all remote history from a later page, not the draft or system clipboard', async () => {
  const deleted = Promise.withResolvers<{ data: { deleteClipboardItems: { affectedCount: number } } }>()
  gqlFetch.mockResolvedValueOnce(history('first page', 5)).mockResolvedValueOnce(history('second page', 5))
    .mockReturnValueOnce(deleted.promise).mockResolvedValueOnce({ data: { clipboardItems: [], clipboardItemCount: 0 } })
  const clipboard = scope.run(useClipboardData)!
  clipboard.gotoPage(2)
  await Promise.resolve()
  clipboard.clipText.value = 'keep draft'
  const clearing = clipboard.clearHistory()
  await clipboard.clearHistory()
  expect(gqlFetch).toHaveBeenCalledTimes(3)
  expect(gqlFetch).toHaveBeenLastCalledWith(deleteClipboardItemsGQL, { query: 'all:true' }, { dedupe: false })
  expect(clipboard.total.value).toBe(5)
  deleted.resolve({ data: { deleteClipboardItems: { affectedCount: 5 } } })
  await clearing
  expect(gqlFetch).toHaveBeenLastCalledWith(clipboardItemsGQL, { offset: 0, limit: 2, query: '' }, { fresh: true })
  expect(clipboard.page.value).toBe(1)
  expect(clipboard.items.value).toEqual([])
  expect(clipboard.total.value).toBe(0)
  expect(clipboard.clipText.value).toBe('keep draft')
  expect(gqlFetch).toHaveBeenCalledTimes(4)
})

it('leaves the history intact if remote clearing fails', async () => {
  gqlFetch.mockResolvedValueOnce(history('keep row', 5)).mockRejectedValueOnce(new Error('offline'))
  const clipboard = scope.run(useClipboardData)!
  await Promise.resolve()
  await clipboard.clearHistory()
  expect(showActionError).toHaveBeenCalledOnce()
  expect(clipboard.items.value.map(item => item.id)).toEqual(['keep row'])
  expect(clipboard.total.value).toBe(5)
  expect(gqlFetch).toHaveBeenCalledTimes(2)
})

it('keeps both rows and the count until a single deletion succeeds and rejects duplicate clicks', async () => {
  const before = history('neighbor', 2)
  before.data.clipboardItems.push({ id: 'selected', text: 'selected' })
  const failed = Promise.withResolvers<never>()
  gqlFetch.mockResolvedValueOnce(before).mockReturnValueOnce(failed.promise)
    .mockResolvedValueOnce({ data: { deleteClipboardItems: { affectedCount: 1 } } })
    .mockResolvedValueOnce(history('neighbor', 1))
  const clipboard = scope.run(useClipboardData)!
  await Promise.resolve()
  const selected = clipboard.items.value[1]!
  const deleting = clipboard.deleteItem(selected)
  await clipboard.deleteItem(selected)
  expect(gqlFetch).toHaveBeenCalledTimes(2)
  expect(clipboard.items.value.map(item => item.id)).toEqual(['neighbor', 'selected'])
  expect(clipboard.total.value).toBe(2)
  failed.reject(new Error('offline'))
  await deleting
  expect(showActionError).toHaveBeenCalledOnce()
  expect(clipboard.items.value.map(item => item.id)).toEqual(['neighbor', 'selected'])
  expect(clipboard.total.value).toBe(2)
  await clipboard.deleteItem(selected)
  expect(gqlFetch).toHaveBeenNthCalledWith(3, deleteClipboardItemsGQL, { query: 'ids:selected' }, { dedupe: false })
  expect(clipboard.items.value.map(item => item.id)).toEqual(['neighbor'])
  expect(clipboard.total.value).toBe(1)
})
