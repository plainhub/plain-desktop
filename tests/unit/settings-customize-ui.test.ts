import { expect, it, vi } from 'vitest'
import { createRenderer, reactive, ssrContextKey } from 'vue'

const fixture = vi.hoisted(() => ({ store: null as any }))
vi.mock('@/stores/main', () => ({ useMainStore: () => fixture.store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: {} }) }))
vi.mock('pinia', () => ({ storeToRefs: () => ({ app: { value: { capabilities: ['ADB'] } } }) }))
vi.mock('@/views/app-rail/FeatureSortToggleList.vue', () => ({ default: {} }))
import SettingsCustomizeUIView from '@/views/settings/SettingsCustomizeUIView.vue'

it('updates both customization groups independently and follows later store updates on the cached page', () => {
  fixture.store = reactive({ railFeatures: ['FILES'], homeFeatures: ['FILES'] })
  const renderer = createRenderer<any, any>({
    insert: vi.fn(), remove: vi.fn(), createElement: tag => ({ tag }),
    createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(),
    parentNode: () => null, nextSibling: () => null,
    patchProp: vi.fn(),
  })
  const app = renderer.createApp({ ...SettingsCustomizeUIView, render: () => null })
  app.config.globalProperties.$t = (key: string) => key
  app.provide(ssrContextKey, { modules: new Set() })
  const vm = app.mount({})
  const state = vm.$.setupState as any
  try {
    expect(state.sidebarIds).toEqual(['FILES'])
    state.sidebarIds = ['IMAGES', 'FILES']
    expect(fixture.store.railFeatures).toEqual(['IMAGES', 'FILES'])
    expect(fixture.store.homeFeatures).toEqual(['FILES'])
    state.homeIds = ['NOTES']
    expect(fixture.store.homeFeatures).toEqual(['NOTES'])
    fixture.store.homeFeatures = ['FILES', 'NOTES']
    expect(state.homeIds).toEqual(['FILES', 'NOTES'])
    expect(state.sidebarIds).toEqual(['IMAGES', 'FILES'])
    expect(state.sidebarFeatures.some((feature: { id: string }) => feature.id === 'CMD')).toBe(true)
    state.sidebarIds = ['CMD', 'IMAGES', 'FILES']
    expect(fixture.store.homeFeatures).toEqual(['FILES', 'NOTES'])
    expect(state.homeFeatures.some((feature: { id: string }) => feature.id === 'CMD')).toBe(true)
    state.homeIds = ['FILES', 'CMD', 'NOTES']
    expect(fixture.store.homeFeatures).toEqual(['FILES', 'CMD', 'NOTES'])
    expect(fixture.store.railFeatures).toEqual(['CMD', 'IMAGES', 'FILES'])
  } finally { app.unmount() }
})
