import { afterEach, expect, it, vi } from 'vitest'
import { KeepAlive, h, provide, ref } from 'vue'
import { createMemoryHistory, createRouter, routerKey, routeLocationKey, RouterLink } from 'vue-router'
import HomeView from '@/views/home/HomeView.vue'
import HomeSection from '@/views/home/HomeSection.vue'
import FeatureCard from '@/views/home/FeatureCard.vue'
import NavigationProgress from '@/components/NavigationProgress.vue'
import AppRail from '@/views/app-rail/AppRail.vue'
import { clientTemplate, content, click, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('pinia', () => ({ storeToRefs: (store: object) => store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ railFeatures: ['IMAGES', 'VIDEOS'], lastRoutes: {} }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({ capabilities: [], deviceName: 'Test tablet' }) }) }))
vi.mock('@/views/app-rail/RailSettingsPopup.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/home/home', () => ({ useHomeData: () => ({ storageVolumes: ref([]), storage: ref({ free: 32, total: 64 }) }) }))
vi.mock('@/views/home/useHomeFeatureCards', () => ({
  useHomeFeatureCards: () => ({ homeFeatureCards: ref([{ id: 'images', sectionType: 'feature', titleKey: 'images', to: '/images', count: 0 },
    { id: 'files', sectionType: 'feature', titleKey: 'Files', to: '/files', showStorageInfo: true }]) }),
}))
vi.mock('@/views/home/CallPhoneCard.vue', () => ({ default: {} }))
vi.mock('@/views/home/file-index/FileIndexCard.vue', () => ({ default: {} }))
vi.mock('@/views/home/remote-access/RemoteAccessCard.vue', () => ({ default: {} }))

clientTemplate(NavigationProgress, 'src/components/NavigationProgress.vue')
clientTemplate(HomeView, 'src/views/home/HomeView.vue')
clientTemplate(HomeSection, 'src/views/home/HomeSection.vue')
clientTemplate(FeatureCard, 'src/views/home/FeatureCard.vue')
clientTemplate(AppRail, 'src/views/app-rail/AppRail.vue')

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function mount() {
  vi.stubGlobal('document', { querySelector: () => '.page-content' })
  const images = Promise.withResolvers<boolean>()
  const videos = Promise.withResolvers<boolean>()
  const page = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: HomeView },
      { path: '/images', component: () => images.promise.then(() => page) },
      { path: '/files', component: page },
      { path: '/videos', component: () => videos.promise.then(() => page) },
    ],
  })
  await router.push('/')
  const view = renderView({
    setup() {
      provide(routerKey, router)
      provide(routeLocationKey, router.currentRoute.value)
      return () => [h(AppRail), h(KeepAlive, () => h(HomeView)), h(NavigationProgress)]
    },
  }, {}, { RouterLink, VCircularProgress: { render: () => h('progress') } })
  const link = (path: string, source = 'rail-item') => nodes(view.root).find(node =>
    node.tag === 'a' && node.props.href === path && node.props.class.includes(source))!
  const progress = () => [...nodes(view.root), ...nodes(view.portal)].some(node => node.tag === 'progress')
  return { router, images, videos, view, link, progress }
}

it.each(['rail-item', 'feature-card'])('shows progress until a lazy route opens through %s', async source => {
  const { view, link, progress, images, router } = await mount()
  try {
    click(link('/images', source))
    await flush()
    expect(progress()).toBe(true)
    images.resolve(true)
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/images'))
    expect(progress()).toBe(false)
  } finally { view.unmount() }
})

it.each(['cancel', 'failure'])('clears progress on navigation %s', async outcome => {
  const { view, link, progress, images, router } = await mount()
  const error = new Error('chunk unavailable')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  if (outcome === 'cancel') router.beforeEach(() => images.promise)
  try {
    click(link('/images', 'feature-card'))
    await flush()
    expect(progress()).toBe(true)
    if (outcome === 'failure') images.reject(error)
    else images.resolve(false)
    await vi.waitFor(() => expect(progress()).toBe(false))
    expect(router.currentRoute.value.path).toBe('/')
    if (outcome === 'failure') expect(log).toHaveBeenCalledWith(error)
  } finally { view.unmount() }
})

it('keeps the latest navigation visible when a prior route finishes and skips query changes', async () => {
  const { view, progress, images, videos, router } = await mount()
  try {
    const first = router.push('/images')
    await flush()
    const second = router.push('/videos')
    await flush()
    images.resolve(true)
    await first
    expect(progress()).toBe(true)
    videos.resolve(true)
    await second
    expect(progress()).toBe(false)
    const filter = Promise.withResolvers<boolean>()
    router.beforeEach(() => filter.promise)
    const update = router.replace('/videos?page=2')
    await flush()
    expect(progress()).toBe(false)
    filter.resolve(true)
    await update
  } finally { view.unmount() }
})

it('leaves the header to the shared sidebar', async () => {
  const { view } = await mount()
  try {
    await flush()
    expect(content(view.portal)).toBe('')
  } finally { view.unmount() }
})

it('names each Home link by its feature and exposes counts and capacity separately', async () => {
  const { view, link, router } = await mount()
  try {
    for (const [path, title, detail] of [['/files', 'Files', 'storage_free_total'], ['/images', 'images', '0']]) {
      const card = link(path, 'feature-card')
      expect(card.props['aria-label']).toBe(title)
      expect(card.props['aria-describedby']).toBeTruthy()
      const description = nodes(card).find(node => node.props.id === card.props['aria-describedby'])
      expect(content(description!)).toBe(detail)
    }
    click(link('/files', 'feature-card'))
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/files'))
  } finally { view.unmount() }
})
