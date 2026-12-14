<template>
  <clipboard-item v-for="item in items" :key="item.id" :item="item" @delete="$emit('delete', $event)" />
</template>

<script setup lang="ts">
import ClipboardItem from '@/components/ClipboardItem.vue'
import type { IClipboardItem } from '@/lib/interfaces'

defineProps<{ items: IClipboardItem[] }>()
defineEmits<{ delete: [item: IClipboardItem] }>()
</script>
