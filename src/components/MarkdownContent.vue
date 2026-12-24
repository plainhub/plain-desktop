<template>
  <div class="md-container" @click="openImage($event, $t('md_image'))" v-html="html"></div>
</template>

<script setup lang="ts">
import { useOpenMedia } from '@/hooks/open-media'
import { DataType } from '@/lib/data'

defineProps<{ html: string }>()
const { open } = useOpenMedia()

function openImage(event: MouseEvent, imageLabel: string) {
  const target = event.target as HTMLImageElement
  if (target.tagName !== 'IMG' || !target.src || target.closest('a[href]')) return
  const src = target.currentSrc || target.src
  const web = target.dataset.attachment === undefined && /^https?:\/\//i.test(target.getAttribute('src') ?? '')
  open(0, [{
    imageOrigin: web ? 'web' : 'attachment',
    type: DataType.IMAGE, src, name: target.alt || imageLabel, previewIdentity: src,
    path: '', size: 0, durationMs: 0, viewOriginImage: true,
  }], true)
}
</script>
