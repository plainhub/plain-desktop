<template>
  <div class="md-container" v-bind="$attrs" @click="openImage" v-html="html"></div>
  <ImageLightbox v-if="image" :model-value="true" :images="[image]" @update:model-value="closeImage" />
</template>

<script setup lang="ts">
import { onDeactivated, ref, watch } from 'vue'
import ImageLightbox, { type LightboxImage } from './ImageLightbox.vue'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ html: string }>()
const image = ref<LightboxImage | null>(null)

function openImage(event: MouseEvent) {
  const target = event.target as HTMLImageElement
  if (target.tagName !== 'IMG' || !target.src || target.closest('a[href]')) return
  image.value = { src: target.currentSrc || target.src, label: target.alt }
}

function closeImage() {
  image.value = null
}

watch(() => props.html, closeImage)
onDeactivated(closeImage)
</script>
