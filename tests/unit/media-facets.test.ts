import { afterEach, expect, it, vi } from 'vitest'
import { h, KeepAlive, reactive, ref } from 'vue'
import { flush, renderView } from '../helpers/vue-node-renderer'

const fixture = vi.hoisted(() => ({ fetch: vi.fn() }))
const readers = new Map<string, Set<(data: any) => void>>()
const connections = new Set<(connected: boolean | null) => void>()
const context = ref('fixture')
const route = ref({ path: '/images', fullPath: '/images', meta: { group: 'images' }, query: {} as Record<string, string> })
const counter = ref({ images: -1, imagesTrash: -1 })
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: fixture.fetch, getGraphqlContextKey: () => context.value }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {
  subscribe(field: string, handler: (data: any) => void) {
    const handlers = readers.get(field) ?? new Set()
    readers.set(field, handlers)
    handlers.add(handler)
    return () => handlers.delete(handler)
  },
  onConnectionChange(handler: (connected: boolean | null) => void) {
    connections.add(handler)
    return () => connections.delete(handler)
  },
} }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/plugins/router', () => ({ default: { get currentRoute() { return route } }, replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({}), counter }) }))
vi.mock('@/hooks/search', () => ({ useSearch: () => ({ parseQ: vi.fn() }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))

import { provideMediaFacets, useMediaFacets } from '@/hooks/media-facets'
import { useMediaSidebar } from '@/hooks/media-sidebar'
import { bucketsTagsGQL, imageCountGQL } from '@/lib/api/query'
import { DataType } from '@/lib/data'
import emitter from '@/plugins/eventbus'

const calls = (document: string) => fixture.fetch.mock.calls.filter(([query]) => query === document).length
const push = (name: string, data: unknown) => { for (const reader of readers.get(name) ?? []) reader(data) }
const connect = (status: boolean) => { for (const listener of connections) listener(status) }
function mountImages() {
  route.value = { path: '/images', fullPath: '/images', meta: { group: 'images' }, query: {} }
  context.value = 'fixture'
  counter.value = { images: -1, imagesTrash: -1 }
  fixture.fetch.mockReset().mockImplementation(async (document: string) =>
    document === bucketsTagsGQL
      ? { data: { tags: [{ id: 'tag', name: 'Tag' }], mediaBuckets: [{ id: 'bucket', name: 'Folder' }] } }
      : { data: { total: 12, trash: 3 } })
  const state = reactive({ shared: [] as NonNullable<NonNullable<ReturnType<typeof useMediaFacets>>['images']>[] })
  const Reader = { setup() { state.shared.push(useMediaFacets()!.images!); return () => null } }
  const Sidebar = { setup() { useMediaSidebar(DataType.IMAGE, imageCountGQL); return () => h(Reader) } }
  const view = renderView({
    setup() {
      provideMediaFacets(() => route.value.meta.group)
      return () => h('div', [
        h(Reader),
        h(KeepAlive, null, () => route.value.path === '/images' ? h(Sidebar) : null),
        h(Reader),
      ])
    },
  })
  return { ...view, state }
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('shares one image filter snapshot and one sidebar count across entry and refresh events', async () => {
  vi.useFakeTimers()
  const view = mountImages()
  try {
    await flush()
    expect(view.state.shared).toHaveLength(3)
    expect(view.state.shared.every(facets => facets === view.state.shared[0])).toBe(true)
    expect(view.state.shared[1].buckets).toEqual([{ id: 'bucket', name: 'Folder' }])
    expect(counter.value).toEqual({ images: 12, imagesTrash: 3 })
    connect(true)
    route.value = { ...route.value, fullPath: '/images?page=2', query: { page: '2' } }
    await vi.advanceTimersByTimeAsync(3000)
    expect(calls(bucketsTagsGQL)).toBe(1)
    expect(calls(imageCountGQL)).toBe(1)

    emitter.emit('refetch_tags', DataType.IMAGE)
    await flush()
    expect(calls(bucketsTagsGQL)).toBe(2)
    expect(calls(imageCountGQL)).toBe(1)
    push('mediaUpdated', { types: ['IMAGE'] })
    await vi.advanceTimersByTimeAsync(2000)
    expect(calls(bucketsTagsGQL)).toBe(3)
    expect(calls(imageCountGQL)).toBe(2)
    connect(false)
    connect(true)
    await flush()
    expect(calls(bucketsTagsGQL)).toBe(4)
    expect(calls(imageCountGQL)).toBe(3)
  } finally { view.unmount() }
})

it('ignores late image results and releases refresh work when leaving the page', async () => {
  vi.useFakeTimers()
  const view = mountImages()
  try {
    await flush()
    let resolve!: (result: unknown) => void
    fixture.fetch.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    emitter.emit('refetch_tags', DataType.IMAGE)
    push('mediaUpdated', { types: ['IMAGE'] })
    route.value = { path: '/notes', fullPath: '/notes', meta: { group: 'notes' }, query: {} }
    await flush()
    resolve({ data: { tags: [{ id: 'late' }], mediaBuckets: [] } })
    connect(false)
    connect(true)
    emitter.emit('refetch_tags', DataType.IMAGE)
    await vi.advanceTimersByTimeAsync(3000)
    expect(view.state.shared[0].tags).toEqual([{ id: 'tag', name: 'Tag' }])
    expect(calls(bucketsTagsGQL)).toBe(2)
    expect(calls(imageCountGQL)).toBe(1)
    route.value = { path: '/images', fullPath: '/images', meta: { group: 'images' }, query: {} }
    await flush()
    expect(calls(bucketsTagsGQL)).toBe(3)
    expect(calls(imageCountGQL)).toBe(2)
  } finally { view.unmount() }
})

it('loads just the active media library when switching sections', async () => {
  const view = mountImages()
  try {
    await flush()
    for (const group of ['videos', 'docs', 'audios']) {
      route.value = { path: '/' + group, fullPath: '/' + group, meta: { group }, query: {} }
      await flush()
    }
    expect(fixture.fetch.mock.calls.filter(([query]) => query === bucketsTagsGQL).map(([, vars]) => vars.type))
      .toEqual(['IMAGE', 'VIDEO', 'DOC', 'AUDIO'])
  } finally { view.unmount() }
})
