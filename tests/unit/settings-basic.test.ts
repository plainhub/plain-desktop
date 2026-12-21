import * as Vue from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { beforeEach, expect, it, vi } from 'vitest'
import { createRenderer, h, KeepAlive, nextTick, ref, ssrContextKey, type SetupContext } from 'vue'
import SettingsBasicView from '@/views/settings/SettingsBasicView.vue'
import basicSource from '@/views/settings/SettingsBasicView.vue?raw'
import DeveloperLogsView from '@/views/developer/DeveloperLogsView.vue'

const mock = vi.hoisted(() => ({
  local: true, request: vi.fn(), invoke: vi.fn(), open: vi.fn(), pushModal: vi.fn(), clearLogs: vi.fn(),
}))
vi.mock('@/views/settings/MediaExcludedDirs.vue', () => ({ default: { render: () => null } }))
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

const parents = new WeakMap<object, object>()
const renderer = createRenderer<object, object>({
  insert: (child, parent) => { parents.set(child, parent) }, remove: vi.fn(), createElement: () => ({}), createText: () => ({}),
  createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(),
  parentNode: child => parents.get(child) ?? null, nextSibling: () => null, patchProp: vi.fn(),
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

it('skips cache queries and local actions on a remote device', async () => {
  mock.local = false
  const { view, unmount } = mount()
  try {
    await view.backup()
    await view.pickRestore()
    expect(mock.request).not.toHaveBeenCalled()
    expect(mock.invoke).not.toHaveBeenCalled()
    expect(mock.open).not.toHaveBeenCalled()
  } finally { unmount() }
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

it('confirms cache clearing in the row and drops confirmation when leaving', async () => {
  const clicks = new Map<string, () => void>()
  const button = {
    setup(_: unknown, { attrs, slots }: SetupContext) {
      return () => {
        const label = slots.default?.()[0]?.children
        if (typeof label === 'string' && typeof attrs.onClick === 'function') {
          clicks.set(label, attrs.onClick as () => void)
        }
        return h('button')
      }
    },
  }
  const { descriptor } = parse(basicSource)
  const { code } = compileTemplate({
    source: descriptor.template!.content, filename: 'SettingsBasicView.vue', id: 'settings-basic',
    compilerOptions: {
      mode: 'function', prefixIdentifiers: true,
      bindingMetadata: compileScript(descriptor, { id: 'settings-basic' }).bindings,
      isCustomElement: tag => /^i-(lucide|material-symbols):/.test(tag),
    },
  })
  const Page = { ...SettingsBasicView, render: new Function('Vue', code)(Vue) }
  const active = ref(true)
  const app = renderer.createApp({ render: () => h(KeepAlive, null, () => active.value ? h(Page) : null) })
  app.component('v-filled-button', button)
  app.component('v-outlined-button', button)
  app.config.globalProperties.$t = (key: string) => key
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({})
  try {
    await tick()
    clicks.get('basic_settings.clear_cache')!()
    await nextTick()
    expect(mock.pushModal).not.toHaveBeenCalled()
    expect(mock.request.mock.calls).toEqual([['query { appCacheSize }']])
    expect(clicks.has('confirm')).toBe(true)

    clicks.get('cancel')!()
    clicks.clear()
    await nextTick()
    expect(clicks.has('basic_settings.clear_cache')).toBe(true)
    expect(clicks.has('confirm')).toBe(false)
    expect(mock.request).toHaveBeenCalledTimes(1)
    clicks.get('basic_settings.clear_cache')!()
    await nextTick()
    const confirm = clicks.get('confirm')!
    confirm()
    confirm()
    await tick()
    expect(mock.request.mock.calls).toEqual([['query { appCacheSize }'], ['mutation { clearAppCache }'], ['query { appCacheSize }']])

    clicks.get('basic_settings.clear_cache')!()
    await nextTick()
    active.value = false
    await nextTick()
    active.value = true
    await tick()
    confirm()
    await tick()
    expect(mock.request.mock.calls).toEqual([
      ['query { appCacheSize }'], ['mutation { clearAppCache }'], ['query { appCacheSize }'], ['query { appCacheSize }'],
    ])
  } finally { app.unmount() }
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
