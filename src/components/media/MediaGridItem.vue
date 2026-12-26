<template>
  <section class="media-item" :class="{ selected, selecting }" @click.stop="click" @mouseenter.stop="mouseEnter">
    <MediaThumbnail class="image image-thumb" :src="thumbnail" :alt="mediaFileName(item) || $t('md_image')" :thumb-hash="item.thumbHash" />
    <v-icon-button :aria-label="$t(checked ? 'a11y.deselect_item' : 'a11y.select_item') + ': ' + (item.title || item.path.split('/').pop())" class="btn-checkbox" :aria-pressed="checked" @click.stop="toggle">
      <v-check-circle :checked="checked" />
    </v-icon-button>
    <v-icon-button :aria-label="$t('open')" v-if="selection?.checked" v-tooltip="$t('open')" class="btn-zoom sm" @click.stop="view(index)">
      <i-material-symbols:zoom-in-rounded />
    </v-icon-button>
    <div v-if="item.tags.length || info" class="info" :class="{ 'has-tags': item.tags.length }">
      <item-tags :tags="item.tags" :type="dataType" />
      <span v-if="info" class="right">{{ info }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import { useMediaItem, type MediaItem } from '@/hooks/media-item'
import { mediaFileName } from '@/lib/media/file-name'
import { formatDurationMs, formatFileSize } from '@/lib/format'

const props = defineProps<{ item: MediaItem; index: number; showSize?: boolean }>()
const { catalog: { dataType }, video, selection, view, thumbnail, selected, selecting, checked, click, mouseEnter, toggle } = useMediaItem(props)
const info = computed(() => {
  const { item, showSize } = props
  if (video.value) return showSize ? formatFileSize(item.size) : formatDurationMs(video.value.durationMs)
  return item.size > 0 ? formatFileSize(item.size) : ''
})
</script>
