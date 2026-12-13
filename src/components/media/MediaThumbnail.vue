<template>
  <span class="media-thumbnail" :class="{ loaded, 'scale-down': scaleDown }">
    <canvas v-if="thumbHash && !loaded" :key="thumbHash" v-thumb-hash="thumbHash" aria-hidden="true" />
    <img :key="src" :src="src" alt="" @load="loadedSrc = src" @error="onError" />
  </span>
</template>

<script setup lang="ts">
import { computed, ref, type ObjectDirective } from 'vue'
import { thumbHashPreview } from '@/lib/media/thumb-hash'

const vThumbHash: ObjectDirective<HTMLCanvasElement, string> = {
  mounted(canvas, { value }) {
    const pixels = thumbHashPreview(value)
    if (!pixels) return
    canvas.width = pixels.width
    canvas.height = pixels.height
    canvas.getContext('2d')?.putImageData(pixels, 0, 0)
  },
}

const props = defineProps<{ src: string; thumbHash?: string | null; scaleDown?: boolean }>()
const emit = defineEmits<{ error: [] }>()
const loadedSrc = ref<string | null>(null)
const loaded = computed(() => loadedSrc.value === props.src)

function onError() {
  loadedSrc.value = null
  emit('error')
}
</script>

<style scoped>
.media-thumbnail {
  display: grid;
  overflow: hidden;
  background-color: var(--md-sys-color-surface-container-highest);
}

.media-thumbnail.loaded {
  background-color: transparent;
}

canvas,
img {
  grid-area: 1 / 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: cover;
}

img {
  opacity: 0;
}

.loaded img {
  opacity: 1;
}

.scale-down img {
  object-fit: scale-down;
}
</style>
