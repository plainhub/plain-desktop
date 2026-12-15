<template>
  <div class="progress-row">
    <div class="label">
      <slot />
    </div>
    <strong>{{ value }}%</strong>
    <progress :aria-label="label" :value="value" max="100" />
  </div>
</template>

<script setup lang="ts">
defineProps<{ label: string; value: number }>()
</script>

<style scoped lang="scss">
.progress-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 8px;
}
.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
strong { color: var(--transfer-color); }
progress {
  appearance: none;
  grid-column: 1 / -1;
  width: 100%;
  height: var(--track-height, 4px);
  border: 0;
  border-radius: 999px;
  overflow: hidden;
  background: var(--track);
  &::-webkit-progress-bar { background: var(--track); }
  &::-webkit-progress-value { background: var(--transfer-color); }
  &::-moz-progress-bar { background: var(--transfer-color); }
}
</style>
