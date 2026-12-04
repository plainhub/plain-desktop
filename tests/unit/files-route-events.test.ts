vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: vi.fn(() => vi.fn()) } }))
import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, h, KeepAlive, nextTick, ref } from 'vue'
import emitter from '@/plugins/eventbus'
import { useFilesEvents } from '@/views/files/hooks/useFilesEvents'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

function mountFiles(parent: string) {
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  const renderer = createRenderer<any, any>({
    insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
  })
  const route = ref<string | null>('/files?q=owned')
  const sort = ref('UPDATED_AT_DESC')
  const applyRouteQuery = vi.fn()
  const fetch = vi.fn()
  const FilePage = {
    setup() {
      useFilesEvents({
        isActive: ref(false), fileSortBy: sort, routeFullPath: () => route.value, applyRouteQuery, fetch,
        refreshing: ref(false), sorting: ref(false), onDeleted: vi.fn(),
        pageKeyDown: vi.fn(), pageKeyUp: vi.fn(), parentDir: () => parent,
      })
      return () => null
    },
  }
  const app = renderer.createApp({ render: () => h(KeepAlive, null, () => route.value === null ? h('div') : h(FilePage, { key: route.value })) })
  app.mount({})
  return { app, fetch, applyRouteQuery, route, sort }
}

it('refreshes after Windows child uploads across path styles and skips sibling directories', async () => {
  vi.useFakeTimers()
  const { app, fetch } = mountFiles('D:\\Docs')
  try {
    fetch.mockClear()
    const uploaded = (dir: string) => emitter.emit('upload_task_done', { dir, status: 'done' } as import('@/stores/temp').IUploadItem)
    uploaded('D:\\Docs-old')
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetch).not.toHaveBeenCalled()
    uploaded('d:/Docs/Reports')
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetch).toHaveBeenCalledOnce()
  } finally { app.unmount() }
})

it('fetches changed file routes only when their keyed page activates', async () => {
  const { app, fetch, applyRouteQuery, route, sort } = mountFiles('/owned')
  try {
    expect(fetch).toHaveBeenCalledTimes(1)
    fetch.mockClear()
    applyRouteQuery.mockClear()
    route.value = '/files?q=second-owned-directory'
    await nextTick()
    expect(applyRouteQuery).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    fetch.mockClear()
    applyRouteQuery.mockClear()
    route.value = null
    sort.value = 'NAME_ASC'
    await nextTick()
    expect(applyRouteQuery).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    route.value = '/files?q=another-owned-directory'
    await nextTick()
    expect(applyRouteQuery).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
  }
})
