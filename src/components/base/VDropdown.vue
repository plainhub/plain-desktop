<template>
  <div class="v-dropdown-container" :class="{ 'is-block': fullWidth }">
    <div ref="triggerRef" class="v-dropdown-trigger" @click.prevent.stop="toggle">
      <slot name="trigger" />
    </div>
    <VDropdownMenu
      :model-value="modelValue"
      :anchor="triggerRef"
      :anchor-rect="anchorRect"
      :max-height="maxHeight"
      :align-left="alignLeft"
      :match-trigger-width="matchTriggerWidth"
      :nested="nested"
      @opened="emit('opened')"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <slot />
    </VDropdownMenu>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { PropType } from 'vue'
import VDropdownMenu from './VDropdownMenu.vue'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  maxHeight: Number,
  fullWidth: { type: Boolean, default: false },
  alignLeft: Boolean,
  nested: Boolean,
  anchorRect: Function as PropType<() => Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width'>>,
  matchTriggerWidth: { type: Boolean, default: false },
})

const emit = defineEmits(['update:modelValue', 'opened'])

const triggerRef = ref<HTMLElement | null>(null)
defineExpose({ trigger: triggerRef })

function toggle() {
  if (!props.modelValue && !props.nested) {
    document.dispatchEvent(new CustomEvent('dropdown-toggle', { detail: { exclude: triggerRef.value } }))
  }
  emit('update:modelValue', !props.modelValue)
}
</script>

<style lang="scss" scoped>
.v-dropdown-container {
  position: relative;
  display: inline-block;

  &:not(.is-block) > .v-dropdown-trigger {
    width: fit-content;
    max-width: 100%;
  }

  &.is-block {
    display: block;
  }
}
</style>
