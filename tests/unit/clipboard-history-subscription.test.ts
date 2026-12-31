import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useClipboardData } from '@/views/clipboard/clipboard'
import { clipboardItemsGQL } from '@/lib/api/query'

const { gqlFetch, subscribe, stop, handlers } = vi.hoisted(() => {
  const handlers = new Map<string, () => unknown>()
  const stop = vi.fn()
  return {
    gqlFetch: vi.fn(),
    stop,
    handlers,
    subscribe: vi.fn((field: string, next: () => unknown) => {
      handlers.set(field, next)
      return stop
    }),
  }
})
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe } }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/stores/main', async () => {
  const { defineStore } = await import('pinia')
  return { useMainStore: defineStore('main', { state: () => ({ pageSize: 2 }) }) }
})
const temp = vi.hoisted(() => ({ access: ['CLIPBOARD'] as string[] }))
vi.mock('@/stores/temp', async () => {
  const { defineStore } = await import('pinia')
  return { useTempStore: defineStore('temp', { state: () => ({ app: { access: temp.access } }) }) }
})

const history = (id: string, count: number) => ({
  data: { clipboardItems: [{ id, text: id }], clipboardItemCount: count },
})
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  vi.resetAllMocks()
  handlers.clear()
  temp.access = ['CLIPBOARD']
  setActivePinia(createPinia())
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  setActivePinia(undefined)
})

it('reloads the sidebar history when the phone reports a clipboard change', async () => {
  gqlFetch.mockResolvedValueOnce(history('old', 1)).mockResolvedValueOnce(history('copied on phone', 2))
  const clipboard = scope.run(useClipboardData)!
  await Promise.resolve()
  expect(subscribe).toHaveBeenCalledWith('clipboardHistoryChanged', expect.any(Function))
  expect(clipboard.items.value.map(item => item.id)).toEqual(['old'])

  await handlers.get('clipboardHistoryChanged')!()
  expect(gqlFetch).toHaveBeenLastCalledWith(clipboardItemsGQL, { offset: 0, limit: 2, query: '' }, { fresh: true })
  expect(clipboard.items.value.map(item => item.id)).toEqual(['copied on phone'])
  expect(clipboard.total.value).toBe(2)
})

it('keeps the current page and ignores a stale response when refreshing', async () => {
  const stale = Promise.withResolvers<ReturnType<typeof history>>()
  gqlFetch.mockResolvedValueOnce(history('first', 5)).mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(history('second page refreshed', 6))
  const clipboard = scope.run(useClipboardData)!
  await Promise.resolve()
  clipboard.gotoPage(2)
  await handlers.get('clipboardHistoryChanged')!()
  expect(clipboard.page.value).toBe(2)
  expect(gqlFetch).toHaveBeenLastCalledWith(clipboardItemsGQL, { offset: 2, limit: 2, query: '' }, { fresh: true })

  stale.resolve(history('stale', 5))
  await stale.promise
  expect(clipboard.items.value.map(item => item.id)).toEqual(['second page refreshed'])
  expect(clipboard.total.value).toBe(6)
})

it('does not query history when clipboard access is disabled on the phone', async () => {
  temp.access = []
  const clipboard = scope.run(useClipboardData)!
  await Promise.resolve()
  expect(clipboard.clipboardSync.value).toBe(false)
  await handlers.get('clipboardHistoryChanged')!()
  expect(gqlFetch).not.toHaveBeenCalled()
})

it('unsubscribes when the sidebar clipboard is disposed', () => {
  gqlFetch.mockResolvedValue(history('old', 1))
  scope.run(useClipboardData)
  scope.stop()
  expect(stop).toHaveBeenCalledOnce()
})

it('drops cached history on revocation and ignores earlier requests after access returns', async () => {
  const { useTempStore } = await import('@/stores/temp')
  const store = useTempStore()
  const stale = Promise.withResolvers<ReturnType<typeof history>>()
  gqlFetch.mockResolvedValueOnce(history('private', 4)).mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(history('new', 1))
  const clipboard = scope.run(useClipboardData)!
  await Promise.resolve()
  clipboard.gotoPage(2)
  store.app!.access = []
  expect(clipboard.items.value).toEqual([])
  expect(clipboard.total.value).toBe(0)
  expect(clipboard.canClear.value).toBe(false)
  expect(clipboard.page.value).toBe(1)
  await handlers.get('clipboardHistoryChanged')!()
  expect(gqlFetch).toHaveBeenCalledTimes(2)

  store.app!.access = ['CLIPBOARD']
  await Promise.resolve()
  expect(gqlFetch).toHaveBeenLastCalledWith(clipboardItemsGQL, { offset: 0, limit: 2, query: '' }, { fresh: true })
  stale.resolve(history('private', 4))
  await stale.promise
  expect(clipboard.items.value.map(item => item.id)).toEqual(['new'])
  expect(clipboard.total.value).toBe(1)
})
