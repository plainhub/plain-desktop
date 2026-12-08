import { beforeEach, expect, it, vi } from 'vitest'
import { createRenderer, h, KeepAlive, nextTick, ref, ssrContextKey } from 'vue'
import SettingsBasicView from '@/views/settings/SettingsBasicView.vue'
import DeveloperLogsView from '@/views/developer/DeveloperLogsView.vue'

const mock = vi.hoisted(() => ({
  local: true, request: vi.fn(), invoke: vi.fn(), open: vi.fn(), pushModal: vi.fn(), clearLogs: vi.fn(),
}))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => mock.local }))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => mock.request }))
vi.mock('@/lib/api/native-invoke', () => ({ invoke: mock.invoke }))
vi.mock('@/lib/tauri-plugins', () => ({ open: mock.open }))
vi.mock('@/components/modal', () => ({ pushModal: mock.pushModal }))
vi.mock('@/components/ConfirmModal.vue', () => ({ default: {} }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({}) }))
vi.mock('pinia', () => ({ storeToRefs: () => ({ app: { value: { developerMode: false } }, urlTokenKey: { value: null } }) }))
vi.mock('@/hooks/files', () => ({ useDownload: () => ({ downloadFile: vi.fn() }) }))
vi.mock('@/lib/api/query', () => ({
  initQuery: vi.fn(),
  appLogsGQL: 'query appLogs',
  appLogPathGQL: 'query appLogPath',
  initLazyQuery: ({ handle }: { handle: (result: { appLogs: string[] }, error: string) => void }) => ({
    fetch: () => handle({ appLogs: ['synthetic log line'] }, ''),
  }),
}))
vi.mock('@/lib/api/mutation', () => ({ initMutation: () => ({ mutate: mock.clearLogs }), clearAppLogsGQL: '' }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const renderer = createRenderer<object, object>({
  insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}),
  createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(),
  parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
})
const tick = async () => { await new Promise(resolve => setTimeout(resolve, 0)); await nextTick() }

function mount(component = SettingsBasicView) {
  const active = ref(true)
  let view: any
  const Page = { ...component, render(this: any) { view = this.$.setupState; return null } }
  const app = renderer.createApp({ render: () => h(KeepAlive, null, () => active.value ? h(Page) : null) })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({})
  return { view, active, unmount: () => app.unmount() }
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.local = true
  mock.request.mockImplementation(async (query: string) => ({ data: query.includes('clearAppCache') ? { clearAppCache: true } : { appCacheSize: 128 } }))
  mock.invoke.mockResolvedValue(true)
  mock.open.mockResolvedValue('/test/archive.zip')
  mock.pushModal.mockResolvedValue(undefined)
})

it('does not stage if the picker is canceled, and stages only after confirmation', async () => {
  const { view, unmount } = mount()
  try {
    mock.open.mockResolvedValueOnce(null)
    await view.pickRestore()
    expect(mock.pushModal).not.toHaveBeenCalled()
    await view.pickRestore()
    expect(mock.invoke).not.toHaveBeenCalled()
    mock.pushModal.mock.lastCall?.[1].onConfirm()
    await tick()
    expect(mock.invoke).toHaveBeenCalledExactlyOnceWith('native_stage_app_restore', { path: '/test/archive.zip' })
    expect(mock.pushModal.mock.lastCall?.[1].message).toBe('basic_settings.restore_ready')
  } finally { unmount() }
})

it('refreshes cache size after one confirmed clear and never issues a remote cache query or mutation', async () => {
  const { view, active, unmount } = mount()
  try {
    await tick()
    expect(mock.request.mock.calls).toEqual([['query { appCacheSize }']])
    await view.askClearCache()
    expect(mock.request).toHaveBeenCalledTimes(1)
    mock.pushModal.mock.lastCall?.[1].onConfirm()
    await tick()
    expect(mock.request.mock.calls).toEqual([['query { appCacheSize }'], ['mutation { clearAppCache }'], ['query { appCacheSize }']])
    await view.askClearCache()
    const stale = mock.pushModal.mock.lastCall?.[1].onConfirm
    active.value = false
    await nextTick()
    mock.local = false
    active.value = true
    await nextTick()
    stale()
    await view.backup()
    await tick()
    expect(mock.request).toHaveBeenCalledTimes(3)
    expect(mock.invoke).not.toHaveBeenCalled()
  } finally { unmount() }
})


it('exports a ZIP for local logs and does not clear until confirmed or export on remote views', async () => {
  vi.stubGlobal('document', { documentElement: { classList: { contains: () => false } } })
  mock.request.mockResolvedValueOnce({ data: { exportAppLogs: '/test/cache/logs.zip' } })
  mock.clearLogs.mockResolvedValue({ data: { clearAppLogs: true } })
  const { view, active, unmount } = mount(DeveloperLogsView)
  try {
    await view.shareLogs()
    expect(mock.request).toHaveBeenCalledExactlyOnceWith('mutation { exportAppLogs }', undefined, 120_000)
    expect(mock.invoke).toHaveBeenCalledExactlyOnceWith('save_file_as', { path: '/test/cache/logs.zip', name: 'PlainApp-logs.zip' })
    await view.askClearLogs()
    expect(mock.clearLogs).not.toHaveBeenCalled()
    mock.pushModal.mock.lastCall?.[1].onConfirm()
    await tick()
    expect(mock.clearLogs).toHaveBeenCalledTimes(1)
    await view.askClearLogs()
    const confirm = mock.pushModal.mock.lastCall?.[1].onConfirm
    active.value = false
    await nextTick()
    mock.local = false
    active.value = true
    await nextTick()
    confirm()
    await view.shareLogs()
    expect(mock.clearLogs).toHaveBeenCalledTimes(1)
    expect(mock.request).toHaveBeenCalledTimes(1)
  } finally { unmount(); vi.unstubAllGlobals() }
})
