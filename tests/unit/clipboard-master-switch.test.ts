import { effectScope, h, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import VSwitch from '@/components/base/VSwitch.vue'
import LocalClipboard from '@/views/clipboard/LocalClipboard.vue'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'
import { useClipboardMasterSwitch } from '@/views/clipboard/master-switch'

const mock = vi.hoisted(() => ({ request: vi.fn(), subscribe: vi.fn(), local: true }))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => mock.request }))
vi.mock('@/lib/api/mutation', () => ({ setPrefGQL: 'setPref' }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: mock.subscribe } }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => mock.local }))
vi.mock('@/lib/prefs/core', () => ({ preferencesQuery: 'prefs' }))
vi.mock('@/lib/peer/local-clipboard-data', () => ({ clipboardPeers: [] }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/views/clipboard/ClipboardDeviceCard.vue', () => ({ default: { render: () => null } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ get quick() { return visible.value ? 'clipboard' : '' } }) }))

let scope = effectScope()
const visible = ref(false)
beforeEach(() => {
  vi.resetAllMocks()
  scope = effectScope()
  visible.value = false
  mock.local = true
})
afterEach(() => scope.stop())

function mount() {
  return scope.run(() => useClipboardMasterSwitch(() => visible.value))!
}

const permissions = (api_permissions: string[]) => ({ data: { prefs: { api_permissions } } })

it('patches only clipboard in an active local window, and waits for authoritative readback', async () => {
  let finish!: (value: unknown) => void
  const stop = vi.fn()
  mock.subscribe.mockReturnValue(stop)
  mock.request.mockResolvedValueOnce(permissions(['CLIPBOARD', 'FILES']))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce(permissions(['FILES']))
  const control = mount()
  expect(mock.request).not.toHaveBeenCalled()
  visible.value = true
  await vi.waitFor(() => expect(control.enabled.value).toBe(true))
  const saving = control.setEnabled(false)
  expect(control.enabled.value).toBe(false)
  expect(control.saving.value).toBe(true)
  await control.setEnabled(false)
  expect(mock.request.mock.calls).toEqual([
    ['prefs', { keys: ['api_permissions'] }],
    ['setPref', { key: 'api_permissions', value: { CLIPBOARD: false } }],
  ])
  finish({ data: { setPref: true } })
  await saving
  expect(control.enabled.value).toBe(false)
  expect(control.saving.value).toBe(false)
  expect(mock.request).toHaveBeenLastCalledWith('prefs', { keys: ['api_permissions'] })
  visible.value = false
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce())
})

it('never writes a managed remote window and preserves last known state on a refused write', async () => {
  mock.local = false
  visible.value = true
  await mount().setEnabled(true)
  expect(mock.request).not.toHaveBeenCalled()
  mock.local = true
  mock.subscribe.mockReturnValue(vi.fn())
  mock.request.mockResolvedValueOnce(permissions(['FILES'])).mockResolvedValueOnce({ data: { setPref: false } })
  const control = mount()
  await vi.waitFor(() => expect(control.enabled.value).toBe(false))
  await expect(control.setEnabled(true)).rejects.toThrow('refused')
  expect(control.enabled.value).toBe(false)
})

it('treats an omitted permission list as off and lets the user turn it on', async () => {
  visible.value = true
  mock.subscribe.mockReturnValue(vi.fn())
  mock.request.mockResolvedValueOnce({ data: { prefs: {} } })
    .mockResolvedValueOnce({ data: { setPref: true } })
    .mockResolvedValueOnce(permissions(['CLIPBOARD']))
  const control = mount()

  await vi.waitFor(() => expect(control.enabled.value).toBe(false))
  await control.setEnabled(true)
  expect(control.enabled.value).toBe(true)
  expect(mock.request).toHaveBeenCalledWith('setPref', { key: 'api_permissions', value: { CLIPBOARD: true } })
})

it.each([
  { data: null, errors: [{ message: 'read failed' }] },
  { data: { prefs: { api_permissions: null } } },
])('allows retry after an unsuccessful read: %j', async response => {
  visible.value = true
  mock.subscribe.mockReturnValue(vi.fn())
  mock.request.mockResolvedValueOnce(response).mockResolvedValueOnce(permissions(['CLIPBOARD']))
  const control = mount()

  await vi.waitFor(() => expect(control.readFailed.value).toBe(true))
  expect(control.enabled.value).toBeUndefined()
  await control.retry()
  expect(control.readFailed.value).toBe(false)
  expect(control.enabled.value).toBe(true)
})

it('serializes writes and leaves the last click in effect', async () => {
  visible.value = true
  const firstWrite = Promise.withResolvers<unknown>()
  mock.subscribe.mockReturnValue(vi.fn())
  mock.request.mockResolvedValueOnce(permissions(['FILES']))
    .mockReturnValueOnce(firstWrite.promise)
    .mockResolvedValueOnce({ data: { setPref: true } })
    .mockResolvedValueOnce(permissions(['FILES']))
  const control = mount()

  await vi.waitFor(() => expect(control.enabled.value).toBe(false))
  const saving = control.setEnabled(true)
  expect(control.enabled.value).toBe(true)
  await control.setEnabled(false)
  expect(control.enabled.value).toBe(false)
  expect(mock.request).toHaveBeenCalledTimes(2)
  firstWrite.resolve({ data: { setPref: true } })
  await saving
  expect(mock.request.mock.calls).toEqual([
    ['prefs', { keys: ['api_permissions'] }],
    ['setPref', { key: 'api_permissions', value: { CLIPBOARD: true } }],
    ['setPref', { key: 'api_permissions', value: { CLIPBOARD: false } }],
    ['prefs', { keys: ['api_permissions'] }],
  ])
  expect(control.enabled.value).toBe(false)
})

it('renders Retry on a failed read, then allows clicks while the local switch is saving', async () => {
  visible.value = true
  const write = Promise.withResolvers<unknown>()
  mock.subscribe.mockReturnValue(vi.fn())
  mock.request.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { prefs: {} } })
    .mockReturnValueOnce(write.promise)
    .mockResolvedValueOnce({ data: { setPref: true } })
    .mockResolvedValueOnce(permissions([]))
  const view = renderView(clientTemplate({ ...LocalClipboard }, 'src/views/clipboard/LocalClipboard.vue'), {}, {
    VSwitch: clientTemplate({ ...VSwitch }, 'src/components/base/VSwitch.vue'),
    VTextButton: { setup: (_, { slots }) => () => h('button', slots.default?.()) },
    VCircularProgress: { render: () => h('span') },
    VDropdown: { render: () => null },
    VIconButton: { render: () => null },

  })
  const input = () => nodes(view.root).find(node => node.props.role === 'switch')
  try {
    await flush()
    expect(input()).toBeUndefined()
    click(nodes(view.root).find(node => node.tag === 'button' && content(node) === 'retry')!)
    await flush()
    expect(input()?.props.checked).toBe(false)
    expect(input()?.props.disabled).toBeFalsy()

    fire(input()!, 'onChange', { target: { checked: true } })
    await flush()
    expect(input()?.props.checked).toBe(true)
    expect(input()?.props.disabled).toBeFalsy()
    fire(input()!, 'onChange', { target: { checked: false } })
    write.resolve({ data: { setPref: true } })
    await flush()
    expect(input()?.props.checked).toBe(false)
    expect(mock.request).toHaveBeenNthCalledWith(4, 'setPref', { key: 'api_permissions', value: { CLIPBOARD: false } })
  } finally {
    view.unmount()
  }
})
