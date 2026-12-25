import { h, KeepAlive, nextTick, reactive, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useFeedEntriesData } from '@/views/feeds/hooks/useFeedEntriesData'
import { useNotesData } from '@/views/notes/hooks/useNotesData'
import { GqlError } from '@/lib/api/gql-error'
import { HttpErrorCode } from '@/lib/api/http-error-code'
import { encodeBase64 } from '@/lib/strutil'
import { renderView, flush } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({
  route: {} as { path: string; fullPath: string; hash: string; query: Record<string, string>; params: Record<string, string> },
  requests: [] as { query: string; complete: (ids: string[], error?: string) => void; cancel: () => void }[],
}))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: () => () => {} } }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/mutation', () => ({ initMutation: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: (document: string, variables: { query: string }) => {
  const notes = document.includes('query notes(')
  if (!notes && !document.includes('query feedEntries(')) return Promise.resolve({ data: { feeds: [], tags: [] } })
  return new Promise((resolve, reject) => state.requests.push({
    query: variables.query,
    complete: (ids, error) => resolve(error ? { errors: [{ message: error }] } : { data: notes ? { notes: ids.map(id => ({ id, tags: [] })), noteCount: ids.length } : { items: ids.map(id => ({ id, tags: [] })), total: ids.length } }),
    cancel: () => reject(GqlError.fromCode(HttpErrorCode.RequestContextChanged, undefined, true)),
  }))
} }))
vi.mock('vue-router', async original => ({ ...await original<typeof import('vue-router')>(), useRoute: () => state.route }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ pageSize: 50 }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ feedsSyncing: ref(false) }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

function mount<T extends ReturnType<typeof useFeedEntriesData> | ReturnType<typeof useNotesData> = ReturnType<typeof useFeedEntriesData>>(useData: (onDelete: () => void) => T = useFeedEntriesData as (onDelete: () => void) => T, path = '/feeds') {
  state.requests = []
  state.route = reactive({ path, fullPath: path, hash: '', query: {}, params: {} })
  const window = new EventTarget()
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', { getElementsByClassName: () => [], querySelector: () => null, activeElement: null })
  const remove = vi.fn()
  let data!: T
  const visible = ref(true)
  const Sidebar = { setup() { data = useData(remove); return () => h('aside') } }
  const view = renderView({ setup: () => () => h(KeepAlive, null, { default: () => visible.value ? h(Sidebar) : h('div') }) })
  const filter = async (query: string) => {
    const encoded = query ? { q: encodeBase64(query) } : {}
    Object.assign(state.route, { query: encoded, fullPath: query ? path + '?q=' + encoded.q : path })
    await nextTick()
  }
  const key = (key: string, metaKey = false) => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, metaKey }))
  return { data, filter, key, remove, visible, unmount: view.unmount }
}
afterEach(() => vi.unstubAllGlobals())

it('keeps the old feed rows visible but clears selection and blocks shortcuts until the new filter is ready', async () => {
  const { data, filter, key, remove, unmount } = mount()
  try {
    state.requests[0]!.complete(['science1', 'science2'])
    await flush()
    key('a', true)
    data.selectRealAll()
    expect(data.selectedIds.value).toEqual(['science1', 'science2'])
    expect(data.realAllChecked.value).toBe(true)
    await filter('feed_id:bbc')
    expect(state.requests.at(-1)?.query).toBe('feed_id:bbc')
    expect(data.items.value.map(i => i.id)).toEqual(['science1', 'science2'])
    expect(data.selectedIds.value).toEqual([])
    expect(data.realAllChecked.value).toBe(false)
    expect(data.allChecked.value).toBe(false)
    expect(data.switching.value).toBe(true)
    key('a', true)
    key('Delete')
    expect(data.selectedIds.value).toEqual([])
    expect(remove).not.toHaveBeenCalled()
    state.requests.at(-1)!.complete(['bbc1', 'bbc2'])
    await flush()
    expect(data.items.value.map(i => i.id)).toEqual(['bbc1', 'bbc2'])
    expect(data.displayedQuery.value).toBe('feed_id:bbc')
    expect(data.switching.value).toBe(false)
    expect(data.noMore.value).toBe(true)
    key('a', true)
    expect(data.selectedIds.value).toEqual(['bbc1', 'bbc2'])
    await filter('')
    state.requests.at(-1)!.complete(Array.from({length: 100}, (_, index) => `all${index}`))
    await flush()
    expect(data.noMore.value).toBe(false)
    expect(data.selectedIds.value).toEqual([])
  } finally { unmount() }
})

it('ignores older filter replies and shows only the latest successful, empty or failed result', async () => {
  const { data, filter, unmount } = mount()
  try {
    state.requests[0]!.complete(['all1', 'all2'])
    await flush()
    await filter('feed_id:bbc')
    const bbc = state.requests.at(-1)!
    await filter('feed_id:science')
    const science = state.requests.at(-1)!
    science.complete(['science1'])
    await flush()
    bbc.complete(['bbc1'])
    await flush()
    expect(data.items.value.map(i => i.id)).toEqual(['science1'])
    expect(data.displayedQuery.value).toBe('feed_id:science')
    expect(data.switching.value).toBe(false)
    await filter('feed_id:empty')
    expect(data.items.value.map(i => i.id)).toEqual(['science1'])
    state.requests.at(-1)!.complete([])
    await flush()
    expect(data.items.value).toEqual([])
    expect(data.total.value).toBe(0)
    expect(data.switching.value).toBe(false)
    await filter('feed_id:science')
    state.requests.at(-1)!.complete(['science1'])
    await flush()
    await filter('feed_id:error')
    state.requests.at(-1)!.complete([], 'NETWORK_ERROR')
    await flush()
    expect(data.items.value).toEqual([])
    expect(data.total.value).toBe(0)
    expect(data.listError.value).toBe('NETWORK_ERROR')
    expect(data.switching.value).toBe(false)
  } finally { unmount() }
})

it('does not claim a canceled or deactivated query was displayed when revisiting the filter', async () => {
  const { data, filter, key, remove, visible, unmount } = mount()
  try {
    state.requests[0]!.complete(['all1'])
    await flush()
    await filter('feed_id:bbc')
    state.requests.at(-1)!.cancel()
    await flush()
    expect(data.displayedQuery.value).toBe('')
    expect(data.switching.value).toBe(true)
    key('Delete')
    expect(remove).not.toHaveBeenCalled()
    visible.value = false
    await nextTick()
    visible.value = true
    await nextTick()
    state.requests.at(-1)!.complete(['bbc1'])
    await flush()
    expect(data.items.value.map(i => i.id)).toEqual(['bbc1'])
    expect(data.switching.value).toBe(false)
  } finally { unmount() }
})

it('keeps note rows and clears selection across tag and trash filters, applying only the latest query result', async () => {
  const { data, filter, unmount } = mount(useNotesData, '/notes')
  try {
    state.requests[0]!.complete(['study1', 'travel1'])
    await flush()
    data.selectAll()
    data.selectRealAll()
    await filter('tag_id:study')
    const study = state.requests.at(-1)!
    expect(data.items.value.map(i => i.id)).toEqual(['study1', 'travel1'])
    expect(data.selectedIds.value).toEqual([])
    expect(data.realAllChecked.value).toBe(false)
    await filter('tag_id:travel')
    state.requests.at(-1)!.complete(['travel1'])
    await flush()
    study.complete(['study1'])
    await flush()
    expect(data.items.value.map(i => i.id)).toEqual(['travel1'])
    expect(data.displayedQuery.value).toBe('tag_id:travel')
    expect(data.switching.value).toBe(false)
    await filter('trash:true')
    expect(data.items.value.map(i => i.id)).toEqual(['travel1'])
    expect(data.switching.value).toBe(true)
    state.requests.at(-1)!.complete([], 'NETWORK_ERROR')
    await flush()
    expect(data.items.value).toEqual([])
    expect(data.total.value).toBe(0)
    expect(data.listError.value).toBe('NETWORK_ERROR')
    expect(data.switching.value).toBe(false)
  } finally { unmount() }
})
