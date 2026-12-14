import { beforeEach, expect, it, vi } from 'vitest'
import { computed, createSSRApp, h, ref, type SetupContext } from 'vue'
import { renderToString } from 'vue/server-renderer'

const state = vi.hoisted(() => ({ localMode: true, capabilities: ['MEDIA_SCAN'], homeFeatures: ['FILES', 'IMAGES', 'CMD'] }))

beforeEach(() => { state.localMode = true; state.capabilities = ['MEDIA_SCAN']; state.homeFeatures = ['FILES', 'IMAGES', 'CMD'] })

vi.mock('pinia', () => ({ storeToRefs: (value: unknown) => value }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({ capabilities: state.capabilities }), counter: ref({ total: 0, free: 0 }) }) }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => state.localMode }))
vi.mock('@/views/home/home', () => ({ useHomeData: () => ({ storageVolumes: ref([]) }) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ homeFeatures: state.homeFeatures }) }))
vi.mock('@/views/home/FeatureCard.vue', () => ({ default: { props: ['title'], setup: (props: any) => () => h('article', props.title) } }))
vi.mock('@/views/home/file-index/FileIndexCard.vue', () => ({ default: { render: () => h('section', 'file-index') } }))
vi.mock('@/views/home/remote-access/RemoteAccessCard.vue', () => ({ default: { render: () => h('section', 'http-server') } }))
vi.mock('@/views/home/HardwareSharingCard.vue', () => ({ default: { setup: (_: unknown, { slots }: SetupContext) => () => h('section', { 'data-title-icon': slots.icon ? 'true' : undefined }, 'hardware_sharing') } }))
import HomeView from '@/views/home/HomeView.vue'
import { useHomeFeatureCards } from '@/views/home/useHomeFeatureCards'
import { groupHomeCards } from '@/views/home/home-card-groups'

it('includes remote access once in the shared home card list', () => {
  state.capabilities = ['ADB', 'MEDIA_SCAN', 'HTTP_SERVER']
  const { homeFeatureCards } = useHomeFeatureCards(computed(() => '/files'))
  expect(homeFeatureCards.value.map(({ id }) => id)).toEqual([
    'FILES', 'IMAGES', 'CMD', 'file_index', 'remote_access',
  ])
})

it('renders content, tools and management sections in order', async () => {
  state.capabilities = ['ADB', 'MEDIA_SCAN']
  const app = createSSRApp(HomeView)
  app.config.globalProperties.$t = (key: string) => key
  const html = await renderToString(app)
  for (const label of ['content', 'tools', 'home_management', 'page_title.files', 'page_title.images', 'page_title.terminal', 'file-index', 'http-server']) expect(html).toContain(`>${label}<`)
  expect(html.indexOf('>content<')).toBeLessThan(html.indexOf('>page_title.files<'))
  expect(html.indexOf('>tools<')).toBeLessThan(html.indexOf('>page_title.terminal<'))
  expect(html.indexOf('>home_management<')).toBeLessThan(html.indexOf('>file-index<'))
  expect(html.indexOf('>page_title.files<')).toBeLessThan(html.indexOf('>page_title.images<'))
  expect(html.indexOf('>page_title.images<')).toBeLessThan(html.indexOf('>page_title.terminal<'))
  expect(html.indexOf('>page_title.terminal<')).toBeLessThan(html.indexOf('>file-index<'))
  expect(html.indexOf('>file-index<')).toBeLessThan(html.indexOf('>http-server<'))
})

it.each([
  [true, [], true],
  [false, ['HTTP_SERVER'], true],
  [false, [], false],
  [false, ['MEDIA_SCAN'], false],
])('HTTP server visibility for local=%s capabilities=%j', async (localMode, capabilities, visible) => {
  state.localMode = localMode
  state.capabilities = capabilities
  const app = createSSRApp(HomeView)
  app.config.globalProperties.$t = (key: string) => key
  const html = await renderToString(app)
  expect(html.includes('>http-server<')).toBe(visible)
})

it.each([
  { capabilities: [], visible: false },
  { capabilities: ['MEDIA_SCAN'], visible: false },
  { capabilities: ['ADB'], visible: true },
])('shows the Terminal card only with ADB ($capabilities)', async ({ capabilities, visible }) => {
  state.capabilities = capabilities
  const app = createSSRApp(HomeView)
  app.config.globalProperties.$t = (key: string) => key
  expect((await renderToString(app)).includes('>page_title.terminal<')).toBe(visible)
})

it.each([
  [['FILES', 'IMAGES'], false],
  [['CMD', 'IMAGES', 'FILES'], true],
])('preserves saved visibility and order within each section (%j)', async (features, visible) => {
  state.capabilities = ['ADB']
  state.homeFeatures = features
  const app = createSSRApp(HomeView)
  app.config.globalProperties.$t = (key: string) => key
  const html = await renderToString(app)
  expect(html.includes('>page_title.terminal<')).toBe(visible)
  if (visible) {
    expect(html.indexOf('>page_title.images<')).toBeLessThan(html.indexOf('>page_title.files<'))
    expect(html.indexOf('>page_title.files<')).toBeLessThan(html.indexOf('>page_title.terminal<'))
  } else {
    expect(html).not.toContain('>tools<')
  }
})

it('places Terminal immediately after screen mirroring in the default home order', () => {
  state.homeFeatures = []
  state.capabilities = ['ADB', 'SCREEN_MIRROR', 'TELEPHONY']
  const { homeFeatureCards } = useHomeFeatureCards(computed(() => '/files'))
  const ids = homeFeatureCards.value.map(({ id }) => id)
  const screenMirrorIndex = ids.indexOf('SCREEN_MIRROR')
  expect(screenMirrorIndex).toBeGreaterThanOrEqual(0)
  expect(ids[screenMirrorIndex + 1]).toBe('CMD')
  const tools = groupHomeCards(homeFeatureCards.value).find(group => group.titleKey === 'tools')
  expect(tools?.items.map(({ id }) => id)).toContain('CALL_PHONE')
})

it.each(['Macintosh', 'Linux x86_64', 'Windows NT'])('renders hardware sharing in native Tools on %s', async (userAgent) => {
  vi.stubGlobal('navigator', { userAgent })
  vi.stubGlobal('__IS_TAURI__', true)
  try {
    state.homeFeatures = []
    state.capabilities = ['ADB', 'SCREEN_MIRROR']
    const app = createSSRApp(HomeView)
    app.config.globalProperties.$t = (key: string) => key
    const html = await renderToString(app)
    expect(html).toContain('>hardware_sharing<')
    expect(html).not.toContain('data-title-icon')
    expect(html.indexOf('>tools<')).toBeLessThan(html.indexOf('>hardware_sharing<'))
    expect(html.indexOf('>hardware_sharing<')).toBeLessThan(html.indexOf('>page_title.terminal<'))
    const { homeFeatureCards } = useHomeFeatureCards(computed(() => '/files'))
    const tools = groupHomeCards(homeFeatureCards.value).find(group => group.id === 'tools')
    expect(tools?.items.map(item => item.id)).toEqual(['SCREEN_MIRROR', 'HARDWARE_SHARING', 'CMD', 'IMAGE_EDITOR'])
  } finally {
    vi.unstubAllGlobals()
  }
})
