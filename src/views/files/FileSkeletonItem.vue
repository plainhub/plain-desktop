<template>
  <section v-if="!isPhone" class="file-item selectable-card-skeleton">
    <div class="start">
      <div class="skeleton-checkbox"></div>
      <span class="number">{{ index }}</span>
    </div>
    <div class="image skeleton-image"></div>
    <div class="title">
      <div class="skeleton-text lg" style="width: 40%"></div>
    </div>
    <div class="subtitle">
      <div class="skeleton-text" style="width: 30%"></div>
    </div>
    <div class="actions">
      <div class="skeleton-text lg" :style="{ width: recent ? '80px' : '240px' }"></div>
    </div>
  </section>

  <SkeletonItemPhone v-else title-width="60%" :subtitles="[{ width: '45%' }, { width: '40%' }]" :action-count="recent ? 2 : 5" />
</template>

<script setup lang="ts">
interface Props {
  index: number
  isPhone: boolean
  recent?: boolean
}

defineProps<Props>()
</script>
