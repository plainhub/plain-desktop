import { expect, it, vi } from 'vitest'
import { h, nextTick, ref } from 'vue'
import HomeDeviceHeader from '@/views/home/HomeDeviceHeader.vue'
import RailSettingsPopup from '@/views/app-rail/RailSettingsPopup.vue'
import NearbyView from '@/views/chat/NearbyView.vue'
import { click, clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'

const { pushModal, openModal } = vi.hoisted(() => ({ pushModal: vi.fn(), openModal: vi.fn() }))
const stub = () => null
vi.mock('@/components/modal', () => ({ pushModal, openModal }))
vi.mock('@/views/chat/NearbyView.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/base/VDropdownMenu.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/ThemeChanger.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: { render: () => null } }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({ deviceName: 'Test tablet' }) }) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ railFeatures: [] }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-router', () => ({ useRouter: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/device/login-peers', () => ({ findLoginPeer: vi.fn() }))
vi.mock('@/lib/device/client-id', () => ({ getRemoteClientId: vi.fn() }))
vi.mock('@/views/app-rail/features', () => ({ getAvailableFeatures: () => [] }))
vi.mock('@/lib/api/tauri-window', () => ({ openAboutWindow: vi.fn() }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/composables/useBrowserLogout', () => ({ useBrowserLogout: vi.fn() }))
vi.mock('@/composables/useLocaleSwitch', () => ({ useLocaleSwitch: () => ({ locale: ref('en'), availableLocales: ref([]) }) }))
vi.mock('@/lib/api/mutation', () => ({ initMutation: vi.fn(), updateDeviceNameGQL: 'rename' }))
vi.mock('@/lib/api/query', () => ({ initQuery: () => ({ refetch: vi.fn() }), deviceStatusGQL: 'status' }))

it('keeps the gear menu free of device actions and the device name', () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('window', { location: new URL('http://plain.test:8080') })
  try {
    const view = renderView(clientTemplate(RailSettingsPopup, 'src/views/app-rail/RailSettingsPopup.vue'), {}, {
      'v-dropdown': { inheritAttrs: false, setup: (_: unknown, { slots }: { slots: { default: () => unknown } }) => slots.default },
      'v-dropdown-menu': stub,
      'v-icon-button': stub,
      'router-link': { render: () => h('a') },
    })
    try {
      expect(nodes(view.root).some(node => node.props.to === '/settings')).toBe(false)
      expect(content(view.root)).not.toContain('Test tablet')
      expect(nodes(view.root).some(node => ['edit', 'device_discovery.change_device'].includes(node.props['aria-label']))).toBe(false)
    } finally { view.unmount() }
  } finally { vi.unstubAllGlobals() }
})

it.each([true, false])('edits the device name and offers the Home header picker only on web (desktop=%s)', async desktop => {
  vi.stubGlobal('__IS_TAURI__', desktop)
  const view = renderView(clientTemplate(HomeDeviceHeader, 'src/views/home/HomeDeviceHeader.vue'))
  try {
    expect(content(view.root)).toBe('Test tablet')
    const action = (label: string) => nodes(view.root).find(node => node.props['aria-label'] === label)!
    click(action('edit'))
    const options = openModal.mock.lastCall![1]
    expect(options.value).toBe('Test tablet')
    expect(options.getVariables('New name')).toEqual({ name: 'New name' })
    options.done('New name')
    await nextTick()
    expect(content(view.root)).toBe('New name')
    const picker = action('device_discovery.change_device')
    if (desktop) {
      expect(picker).toBeUndefined()
    } else {
      click(picker)
      expect(pushModal).toHaveBeenLastCalledWith(NearbyView, { origin: true })
    }
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
