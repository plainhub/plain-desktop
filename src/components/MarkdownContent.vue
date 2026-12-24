<template>
  <div class="md-container" @click="onClick($event, $t('md_image'))" v-html="html"></div>
</template>

<script setup lang="ts">
import { useOpenMedia } from '@/hooks/open-media'
import { DataType } from '@/lib/data'
import { findHeadingAnchor } from '@/lib/markdown-headings'

defineProps<{ html: string }>()
const { open } = useOpenMedia()

function onClick(event: MouseEvent, imageLabel: string) {
  const target = event.target as HTMLImageElement
  const link = target.closest('a[href]')
  const href = link?.getAttribute('href')
  if (href?.startsWith('#')) {
    event.preventDefault()
    const content = event.currentTarget as HTMLElement
    const headings = Array.from(content.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]'))
    findHeadingAnchor(headings, href)?.scrollIntoView({ block: 'start' })
    return
  }
  if (target.tagName !== 'IMG' || !target.src || link) return
  const src = target.currentSrc || target.src
  const web = target.dataset.attachment === undefined && /^https?:\/\//i.test(target.getAttribute('src') ?? '')
  open(0, [{
    imageOrigin: web ? 'web' : 'attachment',
    type: DataType.IMAGE, src, name: target.alt || imageLabel, previewIdentity: src,
    path: '', size: 0, durationMs: 0, viewOriginImage: true,
  }], true)
}
</script>
