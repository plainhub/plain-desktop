import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { AppFeatureType } from '@/lib/app-feature.generated'
import { useMainStore } from '@/stores/main'
import { useHomeFeatureCards } from '@/views/home/useHomeFeatureCards'
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({ capabilities: ['TELEPHONY', 'PACKAGES', 'SCREEN_MIRROR'] }), counter: ref({ audios: 3, messages: 2 }) }) }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
import { DEFAULT_RAIL_FEATURES, ALL_FEATURES, getAvailableFeatures } from '@/views/app-rail/features'
import { DEFAULT_HOME_FEATURES } from '@/views/home/feature-list'

it('uses common uppercase feature names independently of route groups', () => {
  expect(DEFAULT_RAIL_FEATURES).toEqual(['FILES', 'AUDIO', 'IMAGES', 'VIDEOS', 'CHAT', 'CAMERA'])
  expect(DEFAULT_HOME_FEATURES).toEqual(['AUDIO', 'IMAGES', 'VIDEOS', 'DOCS', 'FILES', 'APPS', 'NOTES', 'FEEDS', 'SMS', 'CALLS', 'CONTACTS', 'SCREEN_MIRROR', 'HARDWARE_SHARING', 'CAMERA', 'CMD', 'IMAGE_EDITOR', 'CALL_PHONE'])
  expect(ALL_FEATURES.find(feature => feature.group === 'audios')?.id).toBe('AUDIO')
  expect(ALL_FEATURES.find(feature => feature.group === 'messages')?.id).toBe('SMS')
})

it('keeps the speaker after screen mirroring without adding a sidebar route', () => {
  const index = DEFAULT_HOME_FEATURES.indexOf(AppFeatureType.SCREEN_MIRROR)
  expect(DEFAULT_HOME_FEATURES[index + 1]).toBe(AppFeatureType.HARDWARE_SHARING)
  expect(getAvailableFeatures([], false).some(feature => feature.id === AppFeatureType.HARDWARE_SHARING)).toBe(false)
  expect(getAvailableFeatures([], true).some(feature => feature.id === AppFeatureType.HARDWARE_SHARING)).toBe(false)
})

it('renders stored feature order with existing routes, counts and file navigation', () => {
  setActivePinia(createPinia())
  const store = useMainStore()
  expect(store.railFeatures).toEqual(['FILES', 'AUDIO', 'IMAGES', 'VIDEOS', 'CHAT', 'CAMERA'])
  store.homeFeatures = [AppFeatureType.SMS, AppFeatureType.AUDIO, AppFeatureType.FILES, AppFeatureType.CALL_PHONE]
  const { homeFeatureCards } = useHomeFeatureCards(computed(() => '/files?q=test'))
  expect(homeFeatureCards.value).toHaveLength(4)
  expect(homeFeatureCards.value).toMatchObject([
    { id: 'SMS', to: '/messages', count: 2, showStorageInfo: false },
    { id: 'AUDIO', to: '/audios', count: 3, showStorageInfo: false },
    { id: 'FILES', to: '/files?q=test', count: undefined, showStorageInfo: true },
    { id: 'CALL_PHONE', to: '', count: undefined, showStorageInfo: false },
  ])
})

it('keeps the generated TypeScript enum equal to the Rust definition', () => {
  execFileSync(process.execPath, [
    fileURLToPath(new URL('../../../plain-core/scripts/gen-app-features.mjs', import.meta.url)),
    '--target=desktop',
    '--consumer-root', fileURLToPath(new URL('../../', import.meta.url)),
  ])
})

it('offers Terminal in the sidebar only on ADB-capable devices and leaves it off by default', () => {
  expect(DEFAULT_RAIL_FEATURES).not.toContain(AppFeatureType.CMD)
  expect(getAvailableFeatures([])).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: AppFeatureType.CMD })]))
  expect(getAvailableFeatures(['ADB'])).toContainEqual(expect.objectContaining({
    id: AppFeatureType.CMD, defaultPath: '/terminal', titleKey: 'page_title.terminal',
  }))
})

it.each([true, false])('offers the camera only for a capable target (desktop=%s)', desktop => {
  expect(getAvailableFeatures([], desktop).some(item => item.id === AppFeatureType.CAMERA)).toBe(false)
  expect(getAvailableFeatures(['HARDWARE_CAMERA'], desktop)).toContainEqual(expect.objectContaining({
    id: AppFeatureType.CAMERA, defaultPath: '/camera', titleKey: 'page_title.camera',
  }))
})
