import { afterEach, expect, it, vi } from 'vitest'
import { h, KeepAlive, nextTick, onActivated, reactive, ref } from 'vue'
import { renderView } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({ route: {} as any, requests: [] as string[], replacePath: vi.fn() }))
const hoistedSort = vi.hoisted(() => ({ appSortBy: null as any }))
vi.mock('vue-router', async original => ({ ...await original<typeof import('vue-router')>(), useRoute: () => state.route }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ pageSize: 50, appSortBy: hoistedSort.appSortBy }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({}), urlTokenKey: ref(null) }) }))
vi.mock('@/plugins/router', () => ({ replacePath: state.replacePath }))
vi.mock('@/lib/api/file', () => ({ getFileUrlByPath: vi.fn() }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: () => vi.fn() } }))
vi.mock('@/lib/api/query', () => ({
  packagesGQL: 'apps', packageStatusesGQL: 'packageStatuses',
  initLazyQuery: ({ document, variables }: any) => ({ loading: ref(false), fetch: () => {
    if (document === 'apps') state.requests.push(variables().sortBy)
  } }),
}))
vi.mock('@/hooks/list', () => ({ useSelectable: () => ({ total: ref(0) }) }))
vi.mock('@/hooks/key-events', () => ({ useKeyEvents: () => ({ keyDown: vi.fn(), keyUp: vi.fn() }) }))
import { useAppsData } from '@/views/apps/hooks/useAppsData'


function routeTo(fullPath: string) {
  const url = new URL(fullPath, 'http://x')
  Object.assign(state.route, { path: url.pathname, fullPath, query: Object.fromEntries(url.searchParams) })
}

async function mountApps(fullPath: string) {
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  state.requests = []
  state.route = reactive({})
  routeTo(fullPath)
  // Mimic vue-router: pushing the current location is a no-op, otherwise the route changes.
  state.replacePath.mockImplementation((_: unknown, target: string) => { if (target !== state.route.fullPath) routeTo(target) })
  let data!: ReturnType<typeof useAppsData>
  const Page = { setup() { data = useAppsData(); onActivated(() => { data.isActive.value = true; data.applyRouteQuery() }); return () => h('section') } }
  // KeepAlive keys pages by full path, as MainView does, so a route change remounts the page.
  const view = renderView({ setup: () => () => h(KeepAlive, null, { default: () => h(Page, { key: state.route.fullPath }) }) })
  await nextTick()
  return { data: () => data, view }
}

afterEach(() => { vi.unstubAllGlobals(); hoistedSort.appSortBy = null })

it.each(['/apps', '/apps?page=1', '/apps?page=1&q=dHlwZTpVU0VS'])('refetches the apps list for every sort option on %s', async (fullPath) => {
  hoistedSort.appSortBy = ref('NAME_ASC')
  const { data, view } = await mountApps(fullPath)
  try {
    expect(state.requests).toEqual(['NAME_ASC'])
    for (const value of ['NAME_DESC', 'SIZE_ASC', 'SIZE_DESC', 'UPDATED_AT_ASC', 'UPDATED_AT_DESC', 'NAME_ASC']) {
      state.requests = []
      data().sort(value)
      await nextTick()
      await nextTick()
      expect(hoistedSort.appSortBy.value).toBe(value)
      expect(state.requests.length).toBeGreaterThan(0)
      expect(new Set(state.requests)).toEqual(new Set([value]))
    }
    state.requests = []
    data().sort('NAME_ASC')
    await nextTick()
    expect(state.requests).toEqual([])
  } finally { view.unmount() }
})

it('returns to page 1 when sorting from a later page', async () => {
  hoistedSort.appSortBy = ref('NAME_ASC')
  const { data, view } = await mountApps('/apps?page=3')
  try {
    state.requests = []
    data().sort('SIZE_DESC')
    await nextTick()
    await nextTick()
    expect(state.replacePath).toHaveBeenLastCalledWith(expect.anything(), '/apps?page=1')
    expect(state.route.fullPath).toBe('/apps?page=1')
    expect(state.requests.length).toBeGreaterThan(0)
    expect(new Set(state.requests)).toEqual(new Set(['SIZE_DESC']))
  } finally { view.unmount() }
})
