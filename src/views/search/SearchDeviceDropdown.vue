<template>
  <v-dropdown v-if="devices.length > 1" v-model="open" @mousedown.stop>
    <template #trigger>
      <v-text-button class="scope-trigger" :aria-expanded="open" :aria-label="`${$t('global_search_scope')}: ${label}`">
        <span>{{ label }}</span>
        <i-lucide:chevron-down />
      </v-text-button>
    </template>
    <div class="device-menu">
      <div class="card-header">
        <strong>{{ $t('global_search_scope') }}</strong>
        <v-text-button @click="search.selectAll(!allSelected)">
          {{ $t(allSelected ? 'global_search_deselect_all' : 'select_all') }}
        </v-text-button>
      </div>
      <div class="popup-grid">
        <label v-for="device in sortedDevices" :key="device.id" class="scope-option">
          <v-checkbox :label="device.name" :checked="selectedIds.has(device.id)" @update:model-value="search.select(device.id, $event)" />
          <span :title="device.name">{{ device.name }}</span>
        </label>
      </div>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { sortByName } from '@/lib/array'
import type { GlobalSearch } from '@/hooks/global-search'

const { search } = defineProps<{ search: GlobalSearch }>()
const { t } = useI18n()
const { devices, targets } = search
const open = ref(false)
const sortedDevices = computed(() => sortByName(devices.value, device => device.name))
const selectedIds = computed(() => new Set(targets.value.map(({ id }) => id)))
const allSelected = computed(() => targets.value.length === devices.value.length)
const label = computed(() => t('global_search_devices', { count: targets.value.length }))
</script>

<style scoped lang="scss">
.v-text-button.scope-trigger {
  border-radius: 999px;
  background: var(--md-sys-color-surface-container);
  color: var(--md-sys-color-on-surface);
  white-space: nowrap;
}

.scope-option {
  display: flex;
  align-items: center;
  cursor: pointer;
  border-radius: 8px;
  font-size: .875rem;
  &:hover { background: var(--md-sys-color-surface-container-low); }
  &:has(:focus-visible) { outline: 2px solid var(--md-sys-color-primary); }
  .v-checkbox { flex: none; }
  span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
}
</style>
