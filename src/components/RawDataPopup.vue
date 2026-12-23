<template>
  <VDropdown v-if="temp.app?.developerMode || summary" v-bind="$attrs" v-model="open" @opened="focusOnOpen && popup?.focus()">
    <template #trigger>
      <slot name="trigger" :open="open" :close="close"><slot /></slot>
    </template>
    <div v-if="summary" class="raw-summary" :role="temp.app?.developerMode ? undefined : 'dialog'" :aria-label="temp.app?.developerMode ? undefined : summary">{{ summary }}</div>
    <pre
      v-if="temp.app?.developerMode"
      ref="popup"
      class="view-raw"
      role="dialog"
      :aria-label="label ?? $t('session_management.view_raw')"
      :tabindex="focusOnOpen ? -1 : 0"
      @keydown.esc.stop="close(); $emit('escape')"
    >{{ data }}</pre>
  </VDropdown>
  <slot v-else :attrs="$attrs" />
</template>

<script setup lang="ts">
import { onDeactivated, ref, watch } from 'vue'
import { useTempStore } from '@/stores/temp'
import VDropdown from '@/components/base/VDropdown.vue'

defineOptions({ inheritAttrs: false })
defineProps<{ data: unknown; label?: string; focusOnOpen?: boolean; summary?: string }>()
defineEmits<{ escape: [] }>()
const temp = useTempStore()
const open = ref(false)
const popup = ref<HTMLElement>()

function close() {
  open.value = false
}

watch(() => temp.app?.developerMode, close)
onDeactivated(close)
</script>

<style scoped lang="scss">
.raw-summary {
  padding: 8px 16px;
  max-width: min(320px, calc(100vw - 32px));
  overflow-wrap: anywhere;
}
</style>
