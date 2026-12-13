<template>
  <VDropdown v-if="temp.app?.developerMode" v-bind="$attrs" v-model="open" :borderless="borderless" @opened="focusOnOpen && popup?.focus()">
    <template #trigger>
      <slot name="trigger" :open="open" :close="close"><slot /></slot>
    </template>
    <pre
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
defineProps<{ data: unknown; borderless?: boolean; label?: string; focusOnOpen?: boolean }>()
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
