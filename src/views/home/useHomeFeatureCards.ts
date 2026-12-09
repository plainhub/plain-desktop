import { AppFeatureType } from '@/lib/app-feature.generated'
import { computed, type Component, type ComputedRef } from 'vue'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import { isLocalMode } from '@/lib/device/local-mode'
import { Capability } from '@/lib/data'
import { hasFeature } from '@/lib/feature'
import {
  DEFAULT_HOME_FEATURES,
  getAvailableHomeFeatures,
  normalizeHomeFeatures,
  type HomeSectionFeature,
} from './features'

export interface HomeFeatureCard {
  id: AppFeatureType
  icon: Component
  titleKey: string
  sectionType: 'feature' | 'call_phone'
  to: string
  count?: number
  showStorageInfo: boolean
}

type FixedHomeSection = 'terminal' | 'file_index' | 'remote_access'
type FixedHomeCard = { id: FixedHomeSection; sectionType: FixedHomeSection }

export function useHomeFeatureCards(filesPath: ComputedRef<string>) {
  const mainStore = useMainStore()
  const { app, counter } = storeToRefs(useTempStore())

  const availableFeatures = computed(() => getAvailableHomeFeatures(app.value?.capabilities))

  const homeFeatureCards = computed(() => {
    const availableMap = new Map(availableFeatures.value.map((feature) => [feature.id, feature]))
    const sourceFeatures = Array.isArray(mainStore.homeFeatures) ? mainStore.homeFeatures : DEFAULT_HOME_FEATURES
    const selectedIds = normalizeHomeFeatures(sourceFeatures, Array.from(availableMap.keys()))
    const selectedFeatures = selectedIds.reduce<HomeSectionFeature[]>((acc, id) => {
      const feature = availableMap.get(id)
      if (feature) acc.push(feature)
      return acc
    }, [])

    const cards: (HomeFeatureCard | FixedHomeCard)[] = selectedFeatures.map((feature) =>
      feature.sectionType === 'feature'
        ? {
            ...feature,
            to: feature.id === AppFeatureType.FILES ? filesPath.value : feature.defaultPath,
            count: feature.countKey ? counter.value[feature.countKey] : undefined,
            showStorageInfo: feature.id === AppFeatureType.FILES,
          }
        : {
            ...feature,
            to: '',
            count: undefined,
            showStorageInfo: false,
          }
    )

    const capabilities = app.value?.capabilities
    if (hasFeature(Capability.ADB, capabilities)) cards.push({ id: 'terminal', sectionType: 'terminal' })
    if (hasFeature(Capability.MEDIA_SCAN, capabilities)) cards.push({ id: 'file_index', sectionType: 'file_index' })
    if (isLocalMode() || hasFeature(Capability.HTTP_SERVER, capabilities)) {
      cards.push({ id: 'remote_access', sectionType: 'remote_access' })
    }

    return cards
  })

  return { homeFeatureCards }
}
