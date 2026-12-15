<template>
  <div class="progress-row">
    <div class="label">
      <slot />
    </div>
    <strong v-if="value !== undefined">{{ value }}%</strong>
    <progress :aria-label="label" :class="{ paused }" :value.attr="value" max="100" />
  </div>
</template>

<script setup lang="ts">
defineProps<{ label: string; value?: number; paused?: boolean }>()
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
  &:indeterminate {
    background: linear-gradient(var(--transfer-color) 0 0) no-repeat var(--track);
    background-size: 32% 100%;
    animation: transfer 1.2s ease-in-out infinite alternate;
    &.paused { animation-play-state: paused; }
    &::-webkit-progress-bar { background: transparent; }
    &::-moz-progress-bar { background: transparent; }
  }
  &::-webkit-progress-bar { background: var(--track); }
  &::-webkit-progress-value { background: var(--transfer-color); }
  &::-moz-progress-bar { background: var(--transfer-color); }
}
@keyframes transfer {
  from { background-position: 0; }
  to { background-position: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  progress:indeterminate { animation: none; }
}
</style>
