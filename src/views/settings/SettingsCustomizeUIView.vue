<template>
  <div class="scroll-content customize-ui">
    <FeatureSortToggleList v-model="sidebarIds" sidebar :features="sidebarFeatures" />
    <FeatureSortToggleList v-model="homeIds" :features="homeFeatures" />
  </div>
</template>

<script setup lang="ts">
import type { AppFeatureType } from '@/lib/app-feature.generated'
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import { getAvailableFeatures } from '@/views/app-rail/features'
import { getAvailableHomeFeatures, normalizeHomeFeatures } from '@/views/home/features'
import FeatureSortToggleList from '@/views/app-rail/FeatureSortToggleList.vue'

const store = useMainStore()
const { app } = storeToRefs(useTempStore())
const sidebarFeatures = computed(() => getAvailableFeatures(app.value?.capabilities))
const homeFeatures = computed(() => getAvailableHomeFeatures(app.value?.capabilities))

const sidebarIds = computed({
  get: () => store.railFeatures.filter((id) => sidebarFeatures.value.some((feature) => feature.id === id)),
  set: (ids: AppFeatureType[]) => { store.railFeatures = ids },
})
const homeIds = computed({
  get: () => normalizeHomeFeatures(store.homeFeatures, homeFeatures.value.map((feature) => feature.id)),
  set: (ids: AppFeatureType[]) => { store.homeFeatures = ids },
})
</script>

<style scoped>
.customize-ui {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
  align-content: start;
  background: var(--md-sys-color-surface-container);
  gap: 16px;
  padding: 16px;
  flex: 1;
  overflow-y: auto;
}
</style>
