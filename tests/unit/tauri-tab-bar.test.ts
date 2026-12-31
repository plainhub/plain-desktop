import { clientTemplate } from '../helpers/vue-node-renderer'
import PeerIcon from '@/components/PeerIcon.vue'
import NearbyView from '@/views/chat/NearbyView.vue'
import VTextButton from '@/components/base/VTextButton.vue'
import VCheckCircle from '@/components/base/VCheckCircle.vue'
import DeviceTransportIcon from '@/components/DeviceTransportIcon.vue'
import iconSource from '@/components/DeviceTransportIcon.vue?raw'
import { usbPeerIds } from '@/lib/device/usb-route'
import { Capability } from '@/lib/data'
import { afterEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { createRenderer, defineComponent, h, nextTick, reactive, ssrContextKey } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import TauriTabBar from '@/components/TauriTabBar.vue'
import WindowControls from '@/components/WindowControls.vue'
import controlsSource from '@/components/WindowControls.vue?raw'
import source from '@/components/TauriTabBar.vue?raw'
import titleBarCapability from '../../src-tauri/capabilities/windows-titlebar.json'
import generatedCapabilities from '../../src-tauri/gen/schemas/capabilities.json'
import tauriConfig from '../../src-tauri/tauri.conf.json'
import defaultCapability from '../../src-tauri/capabilities/default.json'

const fixture = vi.hoisted(() => ({
  store: { app: { deviceName: '', capabilities: [] as string[] } },
  win: {
    setDecorations: vi.fn(),
    onResized: vi.fn(),
    isMaximized: vi.fn(),
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
  },
  push: vi.fn(),
  pushModal: vi.fn(),
  setActiveTab: vi.fn(),
  native: vi.fn(),
  current: vi.fn(),
  addresses: vi.fn(),
}))

vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => fixture.win }))
vi.mock('@/views/about/DesktopUpdateButton.vue', () => ({ default: { render: () => h('button', 'Update') } }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: fixture.push }), useRoute: () => ({ meta: {}, fullPath: '/' }) }))
vi.mock('pinia', async () => ({ storeToRefs: (await import('vue')).toRefs }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => fixture.store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ tabs: [{ id: 'home', path: '/' }, { id: 'feeds', title: 'Feeds', path: '/feeds' }], activeTabId: 'home', setActiveTab: fixture.setActiveTab }) }))
vi.mock('@/lib/device/login-peers', async () => {
  const peers = [{ id: '706c6169-8ed4-8fb1-b534-79c532096b42', name: 'Remote device', deviceType: 'PHONE', online: true }]
  return { loginPeers: (await import('vue')).ref(peers), findLoginPeer: (id: string) => peers.find(peer => peer.id === id) }
})
vi.mock('@/lib/api/gql-client', () => ({ nativeGqlFetch: fixture.native, gqlFetch: fixture.current }))
vi.mock('@/lib/api/local-server', () => ({ readLocalAddresses: fixture.addresses }))
vi.mock('@/plugins/i18n', () => ({ default: {} }))
vi.mock('@/components/modal', () => ({ pushModal: fixture.pushModal }))
vi.mock('@/components/UsbConnectionMenu.vue', () => ({ default: () => null }))
vi.mock('@/components/contextmenu', () => ({ contextmenu: vi.fn() }))
vi.mock('@/views/chat/NearbyView.vue', () => ({ default: {} }))

function compileRender(source: string, filename: string) {
  const { descriptor } = parse(source)
  const template = compileTemplate({
    source: descriptor.template!.content,
    filename,
    id: 'tab-bar',
    compilerOptions: {
      mode: 'function',
      prefixIdentifiers: true,
      bindingMetadata: compileScript(descriptor, { id: 'tab-bar' }).bindings,
      isCustomElement: tag => tag.startsWith('i-material-symbols:'),
    },
  })
  return new Function('Vue', template.code)(Vue)
}
DeviceTransportIcon.render = compileRender(iconSource, 'DeviceTransportIcon.vue')
TauriTabBar.render = compileRender(source, 'TauriTabBar.vue')
WindowControls.render = compileRender(controlsSource, 'WindowControls.vue')

type Node = { tag?: string; className?: string; dragRegion?: string | null; text: string; children: Node[]; parent?: Node; title?: string; onClick?: () => void }
const node = (text = ''): Node => ({ text, children: [] })
function remove(child: Node) {
  const siblings = child.parent?.children
  if (siblings) siblings.splice(siblings.indexOf(child), 1)
  child.parent = undefined
}

const renderer = createRenderer<Node, Node>({
  insert(child, parent, anchor) {
    remove(child)
    child.parent = parent
    parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, child)
  },
  remove,
  createElement: tag => ({ ...node(), tag }),
  createText: node,
  createComment: () => node(),
  setText: (target, text) => { target.text = text },
  setElementText: (target, text) => { target.text = text },
  parentNode: child => child.parent ?? null,
  nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null,
  patchProp: (target, key, _, value) => {
    if (key === 'class') target.className = value
    if (key === 'data-tauri-drag-region') target.dragRegion = value
    if (key === 'onClick') target.onClick = value
    if (key === 'title' || key === 'aria-label') target.title = value
  },
})

function descendants(root: Node): Node[] {
  return [root, ...root.children.flatMap(descendants)]
}

afterEach(() => {
  usbPeerIds.value = []
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it.each(['706c6169-8ed4-8fb1-b534-79c532096b42', ''])('shows the local name with selected peer "%s"', async (peerId) => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { pathname: peerId ? `/${peerId}/` : '/' } }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  fixture.store = reactive({ app: { deviceName: peerId ? 'Remote device' : 'Local workstation', capabilities: [Capability.APP_UPDATES] } })
  fixture.native.mockResolvedValue({ data: { app: { deviceName: 'Local workstation', deviceType: 'COMPUTER' } } })
  fixture.current.mockResolvedValue({ data: { app: { deviceName: 'Local workstation', deviceType: 'COMPUTER' } } })
  fixture.addresses.mockRejectedValue(new Error('Addresses unavailable'))

  const app = renderer.createApp(TauriTabBar)
  app.provide(ssrContextKey, { modules: new Set() })
  app.config.globalProperties.$t = (key: string) => key
  app.component('DeviceTransportIcon', DeviceTransportIcon)
  app.component('UsbConnectionMenu', () => null)
  app.component('PeerIcon', clientTemplate(PeerIcon, 'src/components/PeerIcon.vue'))
  app.component('DeviceTypeIcon', (props: any) => h('svg', { title: props.deviceType }))
  app.component('VCheckCircle', clientTemplate(VCheckCircle, 'src/components/base/VCheckCircle.vue'))
  app.component('VTextButton', clientTemplate(VTextButton, 'src/components/base/VTextButton.vue'))
  app.component('VDropdown', defineComponent({
    inheritAttrs: false,
    props: { modelValue: Boolean },
    emits: ['update:modelValue'],
    setup(props, { emit, slots }) {
      return () => [
        h('div', { onClick: () => emit('update:modelValue', !props.modelValue) }, slots.trigger?.()),
        props.modelValue && slots.default?.(),
      ]
    },
  }))

  const root = node()
  app.mount(root)
  try {
    const bar = root.children[0]
    expect(bar.children.filter(child => child.text === 'Update')).toHaveLength(peerId ? 0 : 1)
    if (!peerId) expect(bar.children.filter(child => child.text || child.children.length).at(-1)?.text).toBe('Update')
    const selector = descendants(root).find(item => item.title === 'device_discovery.change_device')!
    expect(selector.className?.split(' ')).not.toContain('active')
    const toggleMenu = () => {
      let target = descendants(root).find(item => item.text === fixture.store.app.deviceName)
      while (target && !target.onClick) target = target.parent
      target!.onClick!()
      expect(fixture.setActiveTab).not.toHaveBeenCalled()
      expect(fixture.push).not.toHaveBeenCalled()
    }
    const options = () => descendants(root).filter(item => item.className?.split(' ').includes('device-option'))
    const localRow = () => options().find(item => item.title?.endsWith(' workstation'))
    toggleMenu()
    await new Promise<void>(resolve => setImmediate(resolve))

    expect(options().map(item => item.title)).toEqual(['Local workstation', 'Remote device'])
    const checked = options().filter(option => descendants(option).some(item => item.className === 'check-circle checked'))
    expect(checked.map(item => item.title)).toEqual([fixture.store.app.deviceName])
    expect(descendants(root).some(item => item.className === 'login-badge')).toBe(false)
    expect(descendants(root).filter(item => item.className === 'online-dot')).toHaveLength(2)
    expect(descendants(root).some(item => item.text === 'Remote device')).toBe(true)
    const icons = () => descendants(root).filter(item => item.className === 'usb-badge')
    expect(icons()).toHaveLength(0)
    usbPeerIds.value = ['706c6169-8ed4-8fb1-b534-79c532096b42']
    await nextTick()
    expect(icons()).toHaveLength(1)
    expect(icons()[0].parent?.className).toBe('peer-icon')
    expect(options().find(item => item.title === 'Remote device')).toBeDefined()
    expect(descendants(options().find(item => item.title === 'Remote device')!).includes(icons()[0])).toBe(true)
    expect(descendants(selector).some(item => item.title === 'USB')).toBe(false)
    toggleMenu()
    await nextTick()
    expect(icons()).toHaveLength(0)
    usbPeerIds.value = ['other']
    await nextTick()
    expect(icons()).toHaveLength(0)
    usbPeerIds.value = []
    await nextTick()
    expect(icons()).toHaveLength(0)
    expect(fixture.native).toHaveBeenCalledTimes(peerId ? 1 : 0)
    expect(fixture.addresses).not.toHaveBeenCalled()
    expect(fixture.current).not.toHaveBeenCalled()

    if (peerId) {
      fixture.native.mockResolvedValue({ data: { app: { deviceName: 'Renamed workstation' } } })
      toggleMenu()
      await new Promise<void>(resolve => setImmediate(resolve))
    } else {
      toggleMenu()
      fixture.store.app.deviceName = 'Renamed workstation'
      await nextTick()
    }
    expect(localRow()?.title).toBe('Renamed workstation')
    expect(options().map(item => item.title)).toEqual(['Remote device', 'Renamed workstation'])
    descendants(root).find(item => item.className === 'v-text-button')!.onClick!()
    await vi.dynamicImportSettled()
    await nextTick()
    expect(fixture.pushModal).toHaveBeenCalledExactlyOnceWith(NearbyView)
    expect(options()).toHaveLength(0)
  } finally {
    app.unmount()
  }
})

it.each([
  { platform: 'windows', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
  { platform: 'linux', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15' },
])('uses the tab bar as the $platform caption only while mounted', async ({ platform, userAgent }) => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('navigator', { userAgent })
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { pathname: '/' } }))
  fixture.store = reactive({ app: { deviceName: 'PC', capabilities: [] as string[] } })
  const win = fixture.win
  const unlisten = vi.fn()
  win.setDecorations.mockResolvedValue(undefined)
  win.onResized.mockResolvedValue(unlisten)
  win.isMaximized.mockResolvedValue(false)
  const app = renderer.createApp(TauriTabBar)
  app.provide(ssrContextKey, { modules: new Set() })
  app.config.globalProperties.$t = (key: string) => key
  app.component('VDropdown', defineComponent(() => () => null))
  const root = node()
  app.mount(root)
  try {
    await vi.waitFor(() => expect(win.setDecorations).toHaveBeenCalledWith(false))
    expect(win.isMaximized).toHaveBeenCalledOnce()
    await nextTick()
    const button = (title: string) => descendants(root).find(item => item.title === title)!
    const bar = root.children[0]
    expect(bar.className?.split(' ')).toContain(platform)
    expect(bar.dragRegion).toBe('')
    expect(descendants(bar).find(item => item.className === 'tabs-row')?.dragRegion).toBe('')
    expect(descendants(bar).find(item => item.className === 'tab-spacer')?.dragRegion).toBe('')
    expect(button('menu.minimize').dragRegion).toBeUndefined()
    expect(button('menu.maximize_window').dragRegion).toBeUndefined()
    expect(button('menu.close_window').dragRegion).toBeUndefined()
    if (platform === 'linux') {
      expect(descendants(button('menu.minimize')).map(item => item.tag)).toContain('i-material-symbols:remove-rounded')
      expect(descendants(button('menu.maximize_window')).map(item => item.tag)).toContain('i-material-symbols:crop-square-outline')
      expect(descendants(button('menu.close_window')).map(item => item.tag)).toContain('i-material-symbols:close-rounded')
    } else {
      expect(descendants(button('menu.minimize')).map(item => item.text)).toContain('\uE921')
      expect(descendants(button('menu.maximize_window')).map(item => item.text)).toContain('\uE922')
    }
    expect(descendants(bar).some(child => child.text === 'Update')).toBe(false)
    fixture.store.app.capabilities.push(Capability.APP_UPDATES)
    await nextTick()
    expect(bar.children.at(-2)?.text).toBe('Update')
    expect(bar.children.at(-1)).toBe(button('menu.minimize').parent)
    button('menu.minimize').onClick!()
    button('menu.maximize_window').onClick!()
    win.isMaximized.mockResolvedValue(true)
    await win.onResized.mock.calls[0][0]()
    await nextTick()
    if (platform === 'linux') expect(descendants(button('menu.restore_window')).map(item => item.tag)).toContain('i-material-symbols:filter-none-outline-rounded')
    else expect(descendants(button('menu.restore_window')).map(item => item.text)).toContain('\uE923')
    button('menu.restore_window').onClick!()
    button('menu.close_window').onClick!()
    expect(win.minimize).toHaveBeenCalledOnce()
    expect(win.toggleMaximize).toHaveBeenCalledTimes(2)
    expect(win.close).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
  }
  expect(unlisten).toHaveBeenCalledOnce()
  expect(win.setDecorations).toHaveBeenLastCalledWith(true)
})


function mountCaption(userAgent: string) {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('navigator', { userAgent })
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { pathname: '/' } }))
  fixture.store = reactive({ app: { deviceName: 'PC', capabilities: [] as string[] } })
  const app = renderer.createApp(TauriTabBar)
  app.provide(ssrContextKey, { modules: new Set() })
  app.config.globalProperties.$t = (key: string) => key
  app.component('VDropdown', defineComponent(() => () => null))
  const root = node()
  app.mount(root)
  return { app, root }
}

it.each([
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
  'Mozilla/5.0 (Linux; Android 15; Pixel 9)',
])('leaves the native caption alone on %s', async userAgent => {
  const { app, root } = mountCaption(userAgent)
  try {
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(fixture.win.setDecorations).not.toHaveBeenCalled()
    expect(descendants(root).some(item => item.title === 'menu.minimize')).toBe(false)
    expect(root.children[0]?.dragRegion).toBeNull()
    expect(root.children[0]?.className?.split(' ')).not.toContain('linux')
  } finally {
    app.unmount()
  }
})

it('preserves the native Linux caption when the custom caption cannot be enabled', async () => {
  const win = fixture.win
  const unlisten = vi.fn()
  win.onResized.mockResolvedValue(unlisten)
  win.isMaximized.mockResolvedValue(false)
  win.setDecorations.mockRejectedValueOnce(new Error('Fixture unsupported compositor')).mockResolvedValue(undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { app, root } = mountCaption('Mozilla/5.0 (X11; Linux x86_64)')
  try {
    await vi.waitFor(() => expect(win.setDecorations).toHaveBeenCalledWith(true))
    expect(descendants(root).some(item => item.title === 'menu.close_window')).toBe(false)
    expect(unlisten).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
  }
})

it('restores native decorations even if Linux caption initialization finishes after unmount', async () => {
  const win = fixture.win
  const unlisten = vi.fn()
  const replacing = Promise.withResolvers<void>()
  win.onResized.mockResolvedValue(unlisten)
  win.isMaximized.mockResolvedValue(false)
  win.setDecorations.mockImplementationOnce(() => replacing.promise).mockResolvedValue(undefined)
  const { app } = mountCaption('Mozilla/5.0 (X11; Linux x86_64)')
  await vi.waitFor(() => expect(win.setDecorations).toHaveBeenCalledWith(false))
  app.unmount()
  replacing.resolve()
  await vi.waitFor(() => expect(win.setDecorations).toHaveBeenLastCalledWith(true))
  expect(unlisten).toHaveBeenCalledOnce()
})

it('uses the existing scoped caption permissions and keeps Tauri native window resizing enabled', () => {
  expect(titleBarCapability.platforms).toEqual(['windows', 'linux'])
  expect(generatedCapabilities['windows-titlebar'].platforms).toEqual(titleBarCapability.platforms)
  expect(titleBarCapability.windows).toEqual(['main', 'window-*'])
  expect(titleBarCapability.permissions).toEqual([
    'core:window:allow-set-decorations',
    'core:window:allow-minimize',
    'core:window:allow-close',
  ])
  expect(defaultCapability.permissions).toContain('core:window:allow-start-dragging')
  expect(defaultCapability.permissions).toContain('core:window:allow-toggle-maximize')
  expect(defaultCapability.permissions).toContain('core:default')
  expect(tauriConfig.app.windows[0]?.resizable).toBe(true)
})
