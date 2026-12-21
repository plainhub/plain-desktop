<template>
  <section class="feature-panel">
    <h2 class="card-title">{{ $t(sidebar ? 'customize_ui_tab_sidebar' : 'customize_ui_tab_home') }}</h2>
    <p>{{ $t(sidebar ? 'drag_to_reorder' : 'drag_to_reorder_cards') }}</p>
    <div class="panel-body">
      <div v-if="sidebar" class="card rail-preview" aria-hidden="true">
        <component :is="item.icon" v-for="item in enabled" :key="item.id" class="feat-icon" />
        <i-lucide:settings-2 class="feat-icon" />
      </div>
      <div class="feature-groups">
        <h3 v-if="sidebar">{{ $t('customize_ui_pinned') }}</h3>
        <div ref="listEl" class="main-list">
          <div
            v-for="(item, idx) in enabled"
            :key="item.id"
            class="interactive-card feature-row"
            :class="{ dragging: fromIndex === idx }"
            :style="itemStyle(idx)"
            @pointerdown="start($event, idx)"
          >
            <i-lucide-grip-vertical class="grip" />
            <component :is="item.icon" class="feat-icon" />
            <span class="feat-name" :title="$t(item.titleKey)">{{ $t(item.titleKey) }}</span>
            <button
              type="button"
              :disabled="enabled.length === 1"
              :aria-label="[$t(action), $t(item.titleKey)].join(' ')"
              @pointerdown.stop
              @click="ids = ids.filter(id => id !== item.id)"
            >{{ $t(action) }}</button>
          </div>
        </div>
        <template v-if="remaining.length">
          <h3>{{ $t(sidebar ? 'customize_ui_menu' : 'customize_ui_hidden') }}</h3>
          <div class="available-features">
            <button
              v-for="item in remaining"
              :key="item.id"
              class="interactive-card"
              type="button"
              :aria-label="[$t('add'), $t(item.titleKey)].join(' ')"
              @click="ids = [...ids, item.id]"
            >
              <component :is="item.icon" class="feat-icon" />
              <span class="feat-name">{{ $t(item.titleKey) }}</span>
              <i-lucide:plus class="plus" />
            </button>
          </div>
        </template>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { AppFeatureType } from '@/lib/app-feature.generated'
import type { Feature } from './features'
import { computed, ref } from 'vue'
import { useDragSort } from '@/hooks/use-drag-sort'

const props = defineProps<{
  sidebar?: boolean
  features: Pick<Feature, 'id' | 'icon' | 'titleKey'>[]
}>()
const ids = defineModel<AppFeatureType[]>({ required: true })
const action = computed(() => props.sidebar ? 'move_to_menu' : 'hide')
const enabled = computed(() => {
  const byId = new Map(props.features.map(item => [item.id, item]))
  return ids.value.map(id => byId.get(id)!)
})
const remaining = computed(() => props.features.filter(item => !ids.value.includes(item.id)))
const listEl = ref<HTMLElement>()
const { fromIndex, itemStyle, start } = useDragSort({
  containerRef: listEl,
  itemSelector: '.feature-row',
  onEnd(from, to) {
    const order = [...ids.value]
    const [moved] = order.splice(from, 1)
    if (!moved) return
    order.splice(to, 0, moved)
    ids.value = order
  },
})
</script>

<style lang="scss" scoped src="./FeatureSortToggleList.scss"></style>
