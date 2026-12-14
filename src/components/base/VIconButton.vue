<template>
  <button class="btn-icon" :class="{ filled: variant === 'filled' }" :disabled="loading">
    <v-circular-progress v-if="loading" indeterminate class="sm" />
    <slot v-else />
  </button>
</template>
<script setup lang="ts">
defineProps<{
  loading?: boolean
  variant?: 'standard' | 'filled'
}>()
</script>
