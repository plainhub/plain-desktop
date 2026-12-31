import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import AppRail from '@/views/app-rail/AppRail.vue'
import FileIndexSetupDialog from '@/components/FileIndexSetupDialog.vue'
import VModal from '@/components/base/VModal.vue'
import VTextButton from '@/components/base/VTextButton.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import { clientTemplate, content, flush, nodes, renderView, type Node } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({ route: {} as any }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ railFeatures: ['FILES', 'CHAT'], lastRoutes: {} }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({ capabilities: [] }) }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-router', () => ({ useRouter: () => ({ currentRoute: state.route, resolve: () => ({ meta: {} }) }) }))
vi.mock('@/views/app-rail/RailSettingsPopup.vue', () => ({ default: () => null }))
vi.mock('@/components/modal', () => ({ modalQueue: ref([]), closeById: vi.fn() }))

const RouterLink = { props: ['to'], setup: (props: { to: string }) => () => h('a', { href: props.to }) }
clientTemplate(AppRail, 'src/views/app-rail/AppRail.vue')
clientTemplate(FileIndexSetupDialog, 'src/components/FileIndexSetupDialog.vue')
clientTemplate(VModal, 'src/components/base/VModal.vue')
clientTemplate(VTextButton, 'src/components/base/VTextButton.vue')
clientTemplate(VFilledButton, 'src/components/base/VFilledButton.vue')

afterEach(() => vi.unstubAllGlobals())

function start(path = '/', desktop = true, mac = true, editing = false, foreground = true) {
  state.route = ref({ path, fullPath: path, meta: { group: path === '/' ? 'home' : 'chat' } })
  vi.stubGlobal('__IS_TAURI__', desktop)
  vi.stubGlobal('navigator', { userAgent: mac ? 'Macintosh' : 'Linux' })
  const body = { style: {} }
  const app = { inert: false, querySelector: () => nodes(view.root).find(node => node.tag === 'a' && node.props.class?.split(' ').includes('active')) }
  class Element {}
  vi.stubGlobal('HTMLElement', Element)
  const original = editing ? { tag: 'input' } : body
  const win = new EventTarget()
  vi.stubGlobal('window', win)
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.set(++id, fn); return id })
  vi.stubGlobal('cancelAnimationFrame', (token: number) => frames.delete(token))
  function paint() {
    for (const [key, fn] of [...frames]) { frames.delete(key); fn(0) }
  }
  const doc = Object.assign(new EventTarget(), { hasFocus: () => foreground, body, activeElement: original, getElementById: (id: string) => id === 'app' ? app : null })
  vi.stubGlobal('document', doc)
  function prepare(element: Node) {
    Object.setPrototypeOf(element, Element.prototype)
    Object.assign(element, {
      focus: () => { doc.activeElement = element },
      contains: (target: unknown) => nodes(element).some(node => node === target),
      querySelector: (selector: string) => nodes(element).find(node => selector === '.rail-item.active'
        && node.props.class?.split(' ').includes('active') && node.tag === 'a'),
    })
  }
  const view = renderView(AppRail, {}, { RouterLink }, prepare)
  return { view, doc, app, original, prepare, paint, win }
}

it.each([['/', 'home'], ['/chat', 'chat']])('starts the Mac desktop window on the active navigation link at %s', async (path, group) => {
  const { view, doc, paint } = start(path)
  try {
    await flush()
    paint()
    paint()
    const link = nodes(view.root).find(node => node.props['aria-label'] === 'page_title.' + group)
    expect(link).toBeDefined()
    expect(doc.activeElement).toBe(link)
    const editor = { tag: 'input' }
    doc.activeElement = editor
    state.route.value = { path: '/files', fullPath: '/files', meta: { group: 'files' } }
    await flush()
    expect(doc.activeElement).toBe(editor)
  } finally { view.unmount() }
})

it.each([[false, true, false], [true, false, false], [true, true, true]])('preserves existing focus (desktop %s, Mac %s, editing %s)', async (desktop, mac, editing) => {
  const { view, doc, original, paint } = start('/', desktop, mac, editing)
  try {
    await flush()
    paint()
    paint()
    expect(doc.activeElement).toBe(original)
  } finally { view.unmount() }
})

it.each([true, false])('names the setup dialog and restores Home on close (rail painted %s)', async painted => {
  const { view, doc, app, prepare, paint } = start()
  await flush()
  if (painted) { paint(); paint() }
  const home = nodes(view.root).find(node => node.props['aria-label'] === 'page_title.home')
  const onContinue = vi.fn()
  const modal = renderView(FileIndexSetupDialog, { modalId: '_modal_1', onContinue, onDismiss: vi.fn() },
    { VModal, VTextButton, VFilledButton, VCircularProgress: () => null }, prepare)
  try {
    await flush()
    paint()
    paint()
    const elements = nodes(modal.portal)
    const dialog = elements.find(node => node.props.role === 'dialog')
    const headline = elements.find(node => node.props.class === 'v-modal-headline')
    expect(headline?.props.id).toBeTruthy()
    expect(dialog?.props['aria-labelledby']).toBe(headline?.props.id)
    expect(content(headline!)).toBe('file_index_setup_title')
    expect(headline?.children.find(node => node.props.class === 'file-access-icon')?.props['aria-hidden']).toBe('true')
    expect(headline?.children.find(node => node.tag === 'span')?.text).toBe('file_index_setup_title')
    expect(dialog?.props['aria-modal']).toBe(true)
    const dismiss = elements.find(node => node.tag === 'button' && content(node) === 'file_index_setup_dismiss')
    expect(dismiss).toBeDefined()
    expect(doc.activeElement).toBe(dismiss)
    expect(app.inert).toBe(true)
    expect(onContinue).not.toHaveBeenCalled()
  } finally {
    modal.unmount()
  }
  try {
    expect(app.inert).toBe(false)
    expect(doc.activeElement).toBe(home)
  } finally { view.unmount() }
})

it('waits for a visible desktop window and a rendered navigation link before taking focus', () => {
  const { view, win, doc, paint } = start('/', true, true, false, false)
  try {
    paint()
    paint()
    expect(doc.activeElement === doc.body).toBe(true)
    doc.hasFocus = () => true
    win.dispatchEvent(new Event('focus'))
    paint()
    paint()
    expect(doc.activeElement).toBe(nodes(view.root).find(node => node.props['aria-label'] === 'page_title.home'))
    const input = { tag: 'input' }
    doc.activeElement = input
    win.dispatchEvent(new Event('focus'))
    paint()
    paint()
    expect(doc.activeElement).toBe(input)
  } finally { view.unmount() }
})

it('keeps desktop navigation focus on the current group after opening a Home card and going Back', async () => {
  const { view, doc, paint } = start()
  const link = (group: string) => nodes(view.root).find(node => node.props['aria-label'] === 'page_title.' + group)
  try {
    paint()
    paint()
    expect(doc.activeElement === link('home')).toBe(true)
    for (const [path, group] of [['/files', 'files'], ['/', 'home']]) {
      state.route.value = { path, fullPath: path, meta: { group } }
      await flush()
      paint()
      paint()
      expect(doc.activeElement === link(group)).toBe(true)
    }
  } finally { view.unmount() }
})
