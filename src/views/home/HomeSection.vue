<template>
  <section class="home-section" :class="`home-section--${group}`">
    <h2 class="section-title">{{ title }}</h2>
    <slot />
  </section>
</template>

<script setup lang="ts">
import type { HomeCardGroup } from './home-card-groups'

defineProps<{ group: HomeCardGroup; title: string }>()
</script>

<style scoped lang="scss">
@use '@/styles/panel';

.home-section:not(:has(> :nth-child(2))) {
  display: none;
}

.home-section {
  --card-gap: 16px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
  gap: var(--card-gap);
}

.home-section > .section-title {
  grid-column: 1 / -1;
  margin-block-end: calc(4px - var(--card-gap));
}

@container panel (max-width: 768px) {
  .home-section {
    --card-gap: 12px;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 1fr));
  }
}

.home-section--management {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, max(340px, (100% - var(--card-gap)) / 2)), 1fr));
  align-items: stretch;
}

.home-section--management:not(:has(> :nth-child(3))) {
  grid-template-columns: minmax(0, 1fr);
}

.home-section--tools :slotted(.hardware-sharing-card) {
  grid-column: span 2;
  align-self: start;
  min-width: 0;
}

@include panel.compact {
  .home-section--tools :slotted(.hardware-sharing-card),
  .home-section--tools :slotted(.phone-card) {
    grid-column: 1 / -1;
  }
}
</style>
