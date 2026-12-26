<template>
  <button class="btn-icon" :class="{ filled: variant === 'filled' }" :disabled="loading" :aria-busy="loading || undefined">
    <v-circular-progress v-if="loading" indeterminate class="sm" aria-hidden="true" />
    <slot v-else />
  </button>
</template>
<script setup lang="ts">
defineProps<{
  loading?: boolean
  variant?: 'standard' | 'filled'
}>()
</script>
