<template>
  <section class="sidebar2-item selectable-card-skeleton">
    <div class="title">
      <div class="skeleton-checkbox checkbox"></div>
      <div class="skeleton-text text lg" style="width: 50%"></div>
    </div>
    <div class="subtitle">
      <span class="number">{{ index }}</span>
      <div class="info">
        <div class="skeleton-text" style="width: 30%"></div>
      </div>
    </div>
    <div v-if="image" class="image">
      <div class="skeleton-image lg"></div>
    </div>
  </section>
</template>

<script setup lang="ts">
interface Props {
  index: number
  image?: boolean
}

withDefaults(defineProps<Props>(), { image: true })
</script>
