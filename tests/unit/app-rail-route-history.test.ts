import { expect, it, vi } from 'vitest'
import { h, nextTick, reactive, ref } from 'vue'
import AppRail from '@/views/app-rail/AppRail.vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

const fixture = vi.hoisted(() => ({ store: {} as any, route: {} as any, device: {} as any }))
vi.mock('@/stores/main', () => ({ useMainStore: () => fixture.store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: fixture.device }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-router', () => ({ useRouter: () => ({
  currentRoute: fixture.route, afterEach: () => vi.fn(),
  resolve: (path: string) => ({ meta: { group: path.startsWith('/settings/') ? 'home' : path.split('/')[1].split('?')[0] } }),
}) }))
vi.mock('@/views/app-rail/RailSettingsPopup.vue', () => ({ default: { render: () => null } }))
const RouterLink = { props: ['to'], setup: (props: { to: string }, { slots }: any) => () => h('a', { href: props.to }, slots.default?.()) }
it('records the current entry route immediately and keeps later page routes separate', async () => {
  fixture.device = ref({ capabilities: [] })
  fixture.store = reactive({ railFeatures: ['NOTES', 'FILES'], lastRoutes: { notes: '/notes?q=stale', files: '/files?q=directory' } })
  fixture.route = ref({ path: '/notes', fullPath: '/notes', meta: { group: 'notes' } })
  const view = renderView(clientTemplate(AppRail, 'src/views/app-rail/AppRail.vue'), {}, {
    RouterLink,
  })
  try {
    expect(fixture.store.lastRoutes.notes).toBe('/notes')
    expect(nodes(view.root).find(node => node.props['aria-label'] === 'page_title.notes')?.props.href).toBe('/notes')
    fixture.route.value = { path: '/files', fullPath: '/files?q=directory', meta: { group: 'files' } }
    await nextTick()
    expect(fixture.store.lastRoutes.notes).toBe('/notes')
    expect(fixture.store.lastRoutes.files).toBe('/files?q=directory')
  } finally { view.unmount() }
  fixture.route.value = { path: '/notes', fullPath: '/notes?q=after-unmount', meta: { group: 'notes' } }
  await nextTick()
  expect(fixture.store.lastRoutes.notes).toBe('/notes')
})


it('renders the existing Terminal route at its selected sidebar position only with ADB', async () => {
  fixture.device = ref({ capabilities: ['ADB'] })
  fixture.store = reactive({ railFeatures: ['FILES'], homeFeatures: ['CMD'], lastRoutes: {} })
  fixture.route = ref({ path: '/', fullPath: '/', meta: { group: 'home' } })
  const view = renderView(clientTemplate(AppRail, 'src/views/app-rail/AppRail.vue'), {}, { RouterLink })
  const entries = () => nodes(view.root).filter(node => node.tag === 'a' && ['/terminal', '/files/recent'].includes(node.props.href))
  try {
    expect(entries().map(node => node.props.href)).toEqual(['/files/recent'])
    fixture.store.railFeatures = ['CMD', 'FILES']
    await nextTick()
    expect(entries().map(node => node.props.href)).toEqual(['/terminal', '/files/recent'])
    expect(entries()[0]?.props['aria-label']).toBe('page_title.terminal')
    fixture.device.value = { capabilities: [] }
    await nextTick()
    expect(entries().map(node => node.props.href)).toEqual(['/files/recent'])
  } finally { view.unmount() }
})

it('returns Home to the last settings section with its query and ignores unrelated routes', async () => {
  fixture.device = ref({ capabilities: [] })
  fixture.store = reactive({ railFeatures: ['FILES'], lastRoutes: { home: '/files/recent' } })
  const files = { path: '/files/recent', fullPath: '/files/recent', meta: { group: 'files' } }
  fixture.route = ref(files)
  const view = renderView(clientTemplate(AppRail, 'src/views/app-rail/AppRail.vue'), {}, { RouterLink })
  const home = () => nodes(view.root).find(node => node.props['aria-label'] === 'page_title.home')!
  try {
    expect(home().props.href).toBe('/')
    fixture.route.value = { path: '/settings/events', fullPath: '/settings/events?q=sync', meta: { group: 'home' } }
    await nextTick()
    expect(home().tag).toBe('button')
    fixture.route.value = files
    await nextTick()
    expect(home().props.href).toBe('/settings/events?q=sync')
  } finally { view.unmount() }
})
