<template>
  <router-link :to="to" class="card feature-card" :aria-label="title" :aria-describedby="storageInfo || countText ? detailId : undefined">
    <div class="card-icon" aria-hidden="true">
      <slot name="icon" />
    </div>
    <div class="card-content" aria-hidden="true">
      <div class="card-title-row">
        <span v-if="countText" :id="storageInfo ? undefined : detailId" class="count">{{ countText }}</span>
        <span class="title">{{ title }}</span>
      </div>
      <div v-if="storageInfo" :id="detailId" class="storage-info">{{ storageInfo }}</div>
    </div>
  </router-link>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'

const detailId = useId()
const props = defineProps<{
  to: string
  title: string
  count?: number
  storageInfo?: string
}>()
const countText = computed(() => props.count !== undefined && props.count >= 0 ? props.count.toLocaleString() : '')
</script>
