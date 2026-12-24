import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, h, KeepAlive, nextTick, reactive, ref } from 'vue'
const state = vi.hoisted(() => ({
  route: { path: '', fullPath: '', query: {} },
  subscriptions: new Map<string, (value: { types: string[] }) => void>(),
  attached: new Set<() => void>(),
  gqlFetch: vi.fn(),
  removeMedia: vi.fn(),
}))
vi.mock('vue-router', async importOriginal => ({ ...await importOriginal<typeof import('vue-router')>(), useRoute: () => state.route }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ pageSize: 50 }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({}), urlTokenKey: ref(null) }) }))
vi.mock('@/lib/api/subscription-client', () => ({
  graphqlSubscriptions: {
    subscribe: (field: string, callback: (value: { types: string[] }) => void) => {
      state.subscriptions.set(field, callback)
      return () => state.subscriptions.delete(field)
    },
    onAttached: (callback: () => void) => {
      state.attached.add(callback)
      return () => state.attached.delete(callback)
    },
  },
}))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: state.gqlFetch }))
vi.mock('@/hooks/media', () => ({
  useMoveToFolder: () => ({}), useBucketsTags: () => ({ tags: ref([]), buckets: ref([]), fetch: vi.fn() }),
  useDeleteMedia: () => ({ remove: state.removeMedia }), useDeleteMediaItem: () => vi.fn(), useBuckets: () => ({ view: vi.fn() }),
}))
vi.mock('@/hooks/media-trash', () => ({ useMediaRestore: () => ({}), useMediaTrash: () => ({}) }))
vi.mock('@/hooks/key-events', () => ({ useKeyEvents: () => ({ keyDown: vi.fn(), keyUp: vi.fn() }) }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/mutation', () => ({
  deleteMediaItemsGQL: 'deleteMediaItems',
  initMutation: () => ({ mutate: vi.fn(), loading: ref(false) }),
}))
import { replacePath } from '@/plugins/router'
import { useMediaRoute, type MediaType } from '@/hooks/media-route'
import { useMediaList } from '@/hooks/media-list'
import { useMediaSelectionActions } from '@/hooks/media-selection'
import { useMediaUpdates } from '@/hooks/media-updates'
import { encodeBase64 } from '@/lib/strutil'
import { DataType } from '@/lib/data'
import emitter from '@/plugins/eventbus'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

function mountMediaPage(dataType: MediaType, routePath: string, collectionQuery?: string) {
  vi.useFakeTimers()
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  state.route = reactive({ path: `/${routePath}`, fullPath: `/${routePath}`, query: {} })
  const first = { id: 'first' }
  const second = { id: 'second' }

  const pending: ((response: { data: { id: string; path?: string }[] }) => void)[] = []
  state.gqlFetch.mockImplementation(() => new Promise((resolve) => pending.push(resolve)))
  let page!: ReturnType<typeof setup>
  const active = ref(true)
  const renderer = createRenderer<object, object>({
    insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
  })
  const doFetch = state.gqlFetch.mockClear()
  function setup() {
    const route = useMediaRoute(dataType, collectionQuery)
    const scrollPaging = ref(false)
    const list = useMediaList(route, {
      document: 'fixture',
      read: (items: { id: string; path?: string }[]) => ({ items }),
    }, { sortBy: ref('UPDATED_AT_DESC'), scrollPaging })
    list.items.value = [first, second]
    useMediaUpdates(route, list)
    const actions = useMediaSelectionActions(route, list.selection)
    return { ...route, ...list.selection, ...actions, ...list.catalog, items: list.items, sentinel: list.sentinel, sort: list.sort, scrollPaging }
  }
  const Page = { setup() {
    page = setup()
    return () => null
  } }
  const app = renderer.createApp({ render: () => h(KeepAlive, null, () => active.value ? h(Page) : null) })
  app.mount({})
  const push = (type = dataType) => state.subscriptions.get('mediaUpdated')?.({ types: [type] })
  const respond = async (request: number, data: { id: string; path?: string }[]) => {
    pending[request]({ data })
    await vi.advanceTimersByTimeAsync(0)
  }
  return { app, active, page, first, second, items: page.items, doFetch, push, respond, pending }
}

const mediaRoutes = [
  [DataType.IMAGE, 'images'], [DataType.VIDEO, 'videos'], [DataType.AUDIO, 'audios'], [DataType.DOC, 'docs'],
] as const

it.each(mediaRoutes)('%s keeps surviving selections while the catalog refreshes', async (dataType, routePath) => {
  const { app, page, first, second, doFetch, push, respond } = mountMediaPage(dataType, routePath)
  try {
    await respond(0, [first, second])
    page.selectAll()
    page.deleteItems()
    push()
    await vi.advanceTimersByTimeAsync(2000)
    expect(doFetch).toHaveBeenLastCalledWith('fixture', expect.objectContaining({ offset: 0, limit: 50 }), { fresh: true })
    expect(page.query.value).toBe('ids:first,second')
    expect(page.confirmingDelete.value).toBe(true)

    await respond(1, [{ id: 'new' }, { ...second }])
    expect(page.query.value).toBe('ids:second')
    expect(page.checked.value).toBe(true)
    expect(page.allChecked.value).toBe(false)
    expect(page.confirmingDelete.value).toBe(false)

    push()
    await vi.advanceTimersByTimeAsync(2000)
    await respond(2, [first])
    expect(page.checked.value).toBe(false)
  } finally { app.unmount() }
})

it.each([[DataType.IMAGE, 'images'], [DataType.VIDEO, 'videos']] as const)(
  '%s uses the deletion receipt for a query-wide trash selection', async (type, routePath) => {
    const { app, page, respond } = mountMediaPage(type, routePath)
    try {
      await respond(0, [{ id: 'first', path: '/media/first' }, { id: 'second', path: '/media/second' }])
      page.q.value = 'trash:true'
      page.total.value = 75
      page.selectAll()
      page.selectRealAll()
      page.deleteItems()
      await page.doDeleteItems()
      expect(state.removeMedia).toHaveBeenLastCalledWith(type, 'trash:true')
    } finally { app.unmount() }
  },
)

it('keeps explicit targets when a catalog push invalidates a query-wide selection', async () => {
  const { app, page, push } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    page.selectAll()
    page.total.value = 10
    page.selectRealAll()
    page.deleteItems()
    expect(page.confirmingDelete.value).toBe(true)
    push()
    await vi.advanceTimersByTimeAsync(2000)
    expect(page.query.value).toBe('ids:first,second')
    expect(page.confirmingDelete.value).toBe(false)
  } finally { app.unmount() }
})

it('refreshes a completed upload without clearing selections or making duplicate requests', async () => {
  const { app, page, doFetch } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    page.selectAll()
    emitter.emit('upload_task_done', {
      status: 'done', fileName: 'fixture.png', id: 'upload', dir: '/fixtures',
      file: new File([], 'fixture.png'), uploadedSize: 0, error: '',
    })
    await vi.advanceTimersByTimeAsync(2000)
    expect(page.query.value).toBe('ids:first,second')
    expect(doFetch).toHaveBeenCalledTimes(2)
  } finally { app.unmount() }
})

it('removes only the affected selection on a targeted media deletion', async () => {
  const { app, page, first, second, respond } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    await respond(0, [first, second])
    page.selectAll()
    emitter.emit('media_items_actioned', { type: DataType.IMAGE, action: 'DELETE', id: first.id, query: 'ids:first' })
    expect(page.query.value).toBe('ids:second')
  } finally { app.unmount() }
})

it('loads videos once without waiting for or reacting to subscription attachment', async () => {
  const { app, first, second, items, respond, pending, push } = mountMediaPage(DataType.VIDEO, 'videos')
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(pending).toHaveLength(1)
    for (let i = 0; i < 2; i++) {
      state.attached.forEach((onAttached) => onAttached())
      await vi.advanceTimersByTimeAsync(0)
      expect(pending).toHaveLength(1)
    }
    await respond(0, [first])
    expect(items.value).toEqual([first])

    push()
    await vi.advanceTimersByTimeAsync(2000)
    expect(pending).toHaveLength(2)
    await respond(1, [second])
    expect(items.value).toEqual([second])
  } finally { app.unmount() }
})

it('ignores a reply from before deactivation and retains the selection on return', async () => {
  const { app, active, page, first, second, pending, push, respond } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    await respond(0, [first, second])
    page.toggleSelect({ shiftKey: false } as MouseEvent, second, 1)
    push()
    await vi.advanceTimersByTimeAsync(2000)
    expect(pending).toHaveLength(2)
    active.value = false
    await vi.advanceTimersByTimeAsync(0)
    active.value = true
    await nextTick()
    await respond(2, [second, first])
    await respond(1, [])
    expect(page.query.value).toBe('ids:second')
  } finally { app.unmount() }
})

it('cancels pending refresh on leave and refreshes again on return', async () => {
  const { app, active, doFetch, push } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    push(DataType.VIDEO)
    await vi.advanceTimersByTimeAsync(2000)
    expect(doFetch).toHaveBeenCalledTimes(1)
    push()
    await vi.advanceTimersByTimeAsync(0)
    expect(doFetch).toHaveBeenCalledTimes(2)
    push()
    active.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(10000)
    expect(doFetch).toHaveBeenCalledTimes(2)
    active.value = true
    await nextTick()
    expect(doFetch).toHaveBeenCalledTimes(3)
    push()
    await vi.advanceTimersByTimeAsync(2000)
    expect(doFetch).toHaveBeenCalledTimes(4)
  } finally { app.unmount() }
})

it.each(mediaRoutes)('%s does not read a different page query before deactivation', async (dataType, routePath) => {
  const { app, page, doFetch } = mountMediaPage(dataType, routePath)
  try {
    expect(doFetch).toHaveBeenCalledTimes(1)
    Object.assign(state.route, { path: '/files', fullPath: '/files?q=directory', query: { q: encodeBase64('parent:/media') } })
    await nextTick()
    expect(doFetch).toHaveBeenCalledTimes(1)
    expect(page.q.value).toBe('')
    Object.assign(state.route, { path: `/${routePath}`, fullPath: `/${routePath}?q=search`, query: { q: encodeBase64('text:music') } })
    await nextTick()
    expect(doFetch).toHaveBeenCalledTimes(2)
    expect(page.q.value).toBe('text:music')
  } finally { app.unmount() }
})

it('refreshes the selected Windows album only for uploads within its directory', async () => {
  const { app, page, doFetch } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    page.filter.bucketId = 'photos'
    page.buckets.value = [{ id: 'photos', name: 'Photos', itemCount: 1, coverItems: [{ path: 'D:\\Photos\\cover.jpg', updatedAt: '', thumbHash: null }] }]
    doFetch.mockClear()
    const uploaded = (dir: string) => emitter.emit('upload_task_done', { dir, fileName: 'sample.jpg', status: 'done' } as import('@/stores/temp').IUploadItem)
    uploaded('D:/Photos-old')
    await vi.advanceTimersByTimeAsync(2000)
    expect(doFetch).not.toHaveBeenCalled()
    uploaded('d:/photos/Trips')
    await vi.advanceTimersByTimeAsync(2000)
    expect(doFetch).toHaveBeenCalledOnce()
  } finally { app.unmount() }
})

it.each([[DataType.IMAGE, 'images'], [DataType.VIDEO, 'videos']] as const)(
  '%s opens, advances and closes a URL preview without reloading the list', async (type, routePath) => {
    const { app, first, second, doFetch, respond } = mountMediaPage(type, routePath)
    try {
      await respond(0, [first, second])
      for (const id of ['first', 'second', '']) {
        state.route.query = id ? { preview: id } : {}
        state.route.fullPath = '/' + routePath + (id ? '?preview=' + id : '')
        await nextTick()
      }
      expect(doFetch).toHaveBeenCalledTimes(1)
    } finally { app.unmount() }
  },
)

it('loads the next visible image page once, stops at a short page and releases the observer on leave', async () => {
  let intersect!: () => void
  const disconnect = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = () => callback([{ isIntersecting: true }])
    }
    observe() {}
    disconnect = disconnect
  })
  const { app, page, active, respond, doFetch } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    await respond(0, [])
    page.scrollPaging.value = true
    page.sentinel.value = {} as HTMLElement
    await nextTick()
    expect(doFetch).toHaveBeenCalledTimes(2)
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: String(i) }))
    await respond(1, rows)
    intersect()
    intersect()
    expect(doFetch).toHaveBeenCalledTimes(3)
    expect(doFetch).toHaveBeenLastCalledWith('fixture', expect.objectContaining({ offset: 50, limit: 50 }))
    await respond(2, [rows[49], { id: '50' }])
    expect(page.items.value).toHaveLength(51)
    intersect()
    expect(doFetch).toHaveBeenCalledTimes(3)
    page.sort('UPDATED_AT_DESC')
    expect(doFetch).toHaveBeenCalledTimes(3)
    page.sort('NAME_ASC')
    expect(page.items.value).toHaveLength(51)
    expect(doFetch).toHaveBeenLastCalledWith('fixture', expect.objectContaining({ offset: 0, sortBy: 'NAME_ASC' }), { fresh: true })
    await respond(3, rows)
    expect(page.items.value).toEqual(rows)
    disconnect.mockClear()
    active.value = false
    await nextTick()
    expect(disconnect).toHaveBeenCalledOnce()
    intersect()
    page.scrollPaging.value = false
    await nextTick()
    expect(doFetch).toHaveBeenCalledTimes(4)
  } finally { app.unmount() }
})

it('keeps playlist pagination and query-wide actions scoped to the saved tracks', async () => {
  const { app, page, doFetch, respond } = mountMediaPage(DataType.AUDIO, 'audios', 'ids:first,second')
  try {
    state.route.query = { library: 'playlists', item: 'mix/a+b' }
    expect(doFetch).toHaveBeenCalledWith('fixture', expect.objectContaining({ query: 'ids:first,second' }), { fresh: true })
    await respond(0, [{ id: 'first' }, { id: 'second' }])
    page.selectRealAll()
    expect(page.query.value).toBe('ids:first,second')
    page.gotoPage(2)
    const next = new URL(vi.mocked(replacePath).mock.calls.at(-1)![1], 'https://example.test')
    expect(Object.fromEntries(next.searchParams)).toEqual({ library: 'playlists', item: 'mix/a+b', page: '2' })
  } finally { app.unmount() }
})

it('refreshes Images immediately on removal and coalesces subsequent updates', async () => {
  const { app, items, doFetch, push, respond, first, second } = mountMediaPage(DataType.IMAGE, 'images')
  try {
    await respond(0, [first, second])
    push()
    await vi.advanceTimersByTimeAsync(0)
    expect(doFetch).toHaveBeenCalledTimes(2)
    await respond(1, [second])
    expect(items.value.map(item => item.id)).toEqual([second.id])
    for (let i = 0; i < 50; i++) push()
    expect(doFetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(doFetch).toHaveBeenCalledTimes(3)
    await respond(2, [])
    await vi.advanceTimersByTimeAsync(10000)
    expect(doFetch).toHaveBeenCalledTimes(3)
  } finally { app.unmount() }
})
