<template>
  <img v-if="isDir" class="svg" src="/ficons/folder.svg" />
  <img v-else-if="thumbUrl && thumbUrl !== failedThumb" class="image-thumb" :src="thumbUrl" @error="failedThumb = thumbUrl; $emit('thumbError')" />
  <img v-else-if="fallbackSrc" class="image-thumb" :src="fallbackSrc" />
  <img v-else-if="extension && extension !== failedExtension" class="svg" :src="`/ficons/${extension}.svg`" @error="failedExtension = extension" />
  <img v-else class="svg" src="/ficons/default.svg" />
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineProps<{ isDir?: boolean; thumbUrl: string; extension?: string; fallbackSrc?: string }>()
defineEmits<{ thumbError: [] }>()
const failedThumb = ref('')
const failedExtension = ref('')
</script>
