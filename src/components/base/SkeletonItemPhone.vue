<template>
  <section class="skeleton-item-phone selectable-card-skeleton">
    <div class="phone-left">
      <div class="skeleton-checkbox"></div>
      <div v-if="image" class="image skeleton-image"></div>
    </div>

    <div class="phone-content">
      <div class="title skeleton-text" :style="{ width: titleWidth }"></div>
      <div v-for="(subtitle, index) in subtitles" :key="index" class="subtitle skeleton-text" :style="{ width: subtitle.width, height: subtitle.height || '16px' }"></div>

      <div v-if="actionCount" class="actions">
        <div v-for="n in actionCount" :key="n" class="skeleton-action-square"></div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
interface SkeletonItem {
  width: string
  height?: string
}

interface Props {
  titleWidth?: string
  subtitles?: SkeletonItem[]
  actionCount?: number
  image?: boolean
}

withDefaults(defineProps<Props>(), {
  titleWidth: '70%',
  subtitles: () => [{ width: '60%', height: '18px' }],
  actionCount: 0,
  image: true,
})
</script>
