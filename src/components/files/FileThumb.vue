<template>
  <img alt="" v-if="isDir" class="svg" src="/ficons/folder.svg" />
  <img v-else-if="thumbUrl && thumbUrl !== failedThumb" class="image-thumb" alt="" :src="thumbUrl" @error="failedThumb = thumbUrl; $emit('thumbError')" />
  <slot v-else-if="$slots.default" />
  <img alt="" v-else-if="extension && extension !== failedExtension" class="svg" :src="`/ficons/${extension}.svg`" @error="failedExtension = extension" />
  <img alt="" v-else class="svg" src="/ficons/default.svg" />
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineProps<{ isDir?: boolean; thumbUrl: string; extension?: string }>()
defineEmits<{ thumbError: [] }>()
const failedThumb = ref('')
const failedExtension = ref('')
</script>
