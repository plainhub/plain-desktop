<template>
  <v-list-item class="collection" :clickable="!disabled" @click="!disabled && emit('open')">
    <template #start><AudioCover :source="path" /></template>
    <template #title><button :disabled="disabled" class="audio-collection-name" @click.stop="emit('open')">{{ name }}</button></template>
    <template v-if="subtitle" #subtitle>{{ subtitle }}</template>
    <template v-if="value" #value>{{ value }}</template>
    <template v-if="$slots.end" #end><slot name="end" /></template>
  </v-list-item>
</template>

<script setup lang="ts">
import AudioCover from '@/components/audio/AudioCover.vue'

defineProps<{ name: string; path?: string | string[]; subtitle: string; value?: string; disabled?: boolean }>()
const emit = defineEmits<{ open: [] }>()
</script>

<style scoped>
li.collection { gap: 16px; border-radius: 16px; }
li :deep(.start) { width: 48px; height: 48px; }
li :deep(img) { object-fit: cover; }
</style>
