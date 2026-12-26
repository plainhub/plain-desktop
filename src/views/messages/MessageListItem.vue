<template>
  <article class="conversation-item selectable-card" :class="{ selected, selecting }">
    <div class="title">
      <v-checkbox :labelled-by="checkboxTitleId" class="checkbox" touch-target="wrapper" :checked="checked" @click.stop="$emit('toggle', $event)" />
      <div :id="checkboxTitleId" class="text"><slot name="title" /></div>
      <slot name="time" />
      <slot name="actions" />
    </div>
    <div class="subtitle"><slot /></div>
  </article>
</template>

<script setup lang="ts">
import { useId } from 'vue'

const checkboxTitleId = useId()
defineProps<{ selected: boolean; selecting: boolean; checked: boolean }>()
defineEmits<{ toggle: [event: MouseEvent] }>()
</script>

<style scoped lang="scss">
.title .text,
.subtitle :slotted(.text) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.title :slotted(.count) {
  font-weight: 400;
  color: var(--md-sys-color-on-surface-variant);
  margin-inline-start: 4px;
  font-size: 0.875rem;
}

.title :slotted(.time) {
  font-size: 0.75rem;
  color: var(--md-sys-color-on-surface-variant);
}

.subtitle {
  color: var(--md-sys-color-on-surface-variant);

  :slotted(.text) {
    flex: 1;
    width: 0;
  }
}
</style>
