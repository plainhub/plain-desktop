import { expect, it, vi } from 'vitest'
import { h, provide, ref } from 'vue'
import { createMemoryHistory, createRouter, routerKey, routeLocationKey, RouterLink } from 'vue-router'
import HomeView from '@/views/home/HomeView.vue'
import FeatureCard from '@/views/home/FeatureCard.vue'
import { clientTemplate, click, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/views/home/home', () => ({ useHomeData: () => ({ storageVolumes: ref([]) }) }))
vi.mock('@/views/home/useHomeFeatureCards', () => ({
  useHomeFeatureCards: () => ({ homeFeatureCards: [{ id: 'images', sectionType: 'feature', titleKey: 'images', to: '/images' }] }),
}))
vi.mock('@/views/home/CallPhoneCard.vue', () => ({ default: {} }))
vi.mock('@/views/home/file-index/FileIndexCard.vue', () => ({ default: {} }))
vi.mock('@/views/home/remote-access/RemoteAccessCard.vue', () => ({ default: {} }))

clientTemplate(HomeView, 'src/views/home/HomeView.vue')
clientTemplate(FeatureCard, 'src/views/home/FeatureCard.vue')

it.each(['success', 'cancel', 'failure'])('shows progress while a home link is pending and clears it on %s', async outcome => {
  const pending = Promise.withResolvers<boolean>()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: HomeView }, { path: '/images', component: () => pending.promise.then(() => ({ render: () => null })) }],
  })
  await router.push('/')
  router.onError(() => {})
  if (outcome === 'cancel') router.beforeEach(() => pending.promise)
  const view = renderView({
    setup() {
      provide(routerKey, router)
      provide(routeLocationKey, router.currentRoute.value)
      return () => h(HomeView)
    },
  }, {}, { RouterLink, VCircularProgress: { render: () => h('progress') } })
  const find = (tag: string) => nodes(view.root).find(node => node.tag === tag)
  const grid = () => nodes(view.root).find(node => node.props.class === 'grids')!
  try {
    click(find('a')!)
    await flush()
    expect(find('progress')).toBeDefined()
    expect(grid().style.display).toBe('none')
    if (outcome === 'failure') pending.reject(new Error('chunk unavailable'))
    else pending.resolve(outcome === 'success')
    await vi.waitFor(() => expect(find('progress')).toBeUndefined())
    expect(grid().style.display).not.toBe('none')
    expect(router.currentRoute.value.path).toBe(outcome === 'success' ? '/images' : '/')
  } finally { view.unmount() }
})
