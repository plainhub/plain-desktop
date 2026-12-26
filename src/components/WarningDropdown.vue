<template>
  <v-dropdown v-model="open" class="warning-indicator">
    <template #trigger>
      <slot name="trigger">
        <button :aria-label="$t('show_info')" class="btn-icon warning-icon"><i-material-symbols:warning-outline /></button>
      </slot>
    </template>
    <div class="warning-dropdown">
      <div class="warning-content">
        <i-material-symbols:error-outline-rounded />
        <div class="warning-text">{{ $t(message) }}</div>
      </div>
      <div v-if="actionLabel" class="warning-actions">
        <v-filled-button :loading="loading" @click="$emit('action')">{{ $t(actionLabel) }}</v-filled-button>
      </div>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
const open = defineModel<boolean>({ required: true })
defineProps<{
  message: string
  actionLabel?: string
  loading?: boolean
}>()
defineEmits<{ action: [] }>()
</script>
