<template>
  <span class="media-thumbnail" :class="{ loaded, 'scale-down': scaleDown }">
    <canvas v-if="thumbHash && !loaded" :key="thumbHash" v-visible-thumbnail :data-thumb-hash="thumbHash" aria-hidden="true" />
    <img :key="src" v-visible-thumbnail="priority === 'high'" :fetchpriority="priority" :data-src="src" alt="" @load="loadedSrc = src" @error="onError" />
  </span>
</template>

<script lang="ts">
import type { ObjectDirective } from 'vue'
import { thumbHashPreview } from '@/lib/media/thumb-hash'

type ThumbnailElement = HTMLImageElement | HTMLCanvasElement

function showThumbnail(element: ThumbnailElement) {
  if ('src' in element) {
    element.src = element.dataset.src!
    return
  }
  const pixels = thumbHashPreview(element.dataset.thumbHash!)
  element.width = pixels?.width ?? 1
  element.height = pixels?.height ?? 1
  if (pixels) element.getContext('2d')?.putImageData(pixels, 0, 0)
}

const observers = new WeakMap<Element | Document, IntersectionObserver>()

function thumbnailRoot(element: ThumbnailElement) {
  return element.closest('.scroll-content') ?? element.ownerDocument
}

const vVisibleThumbnail: ObjectDirective<ThumbnailElement, boolean | undefined> = {
  mounted(element, { value: eager }) {
    if (eager) {
      showThumbnail(element)
      return
    }
    const root = thumbnailRoot(element)
    let observer = observers.get(root)
    if (!observer) {
      observer = new IntersectionObserver((entries, currentObserver) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue
          currentObserver.unobserve(target)
          showThumbnail(target as ThumbnailElement)
        }
      }, 'clientHeight' in root ? { root, rootMargin: `${root.clientHeight}px 0px` } : {})
      observers.set(root, observer)
    }
    observer.observe(element)
  },
  updated(element, { value: eager, oldValue }) {
    if (eager && !oldValue && !element.hasAttribute('src')) {
      observers.get(thumbnailRoot(element))?.unobserve(element)
      showThumbnail(element)
    }
  },
  beforeUnmount(element) {
    observers.get(thumbnailRoot(element))?.unobserve(element)
  },
}
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{ src: string; thumbHash?: string | null; scaleDown?: boolean; priority?: 'high' | 'low' }>()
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
