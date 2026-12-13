<template>
  <section
    v-if="!compact"
    class="media-item selectable-card"
    :class="{ selected, selecting }"
    @click.stop="click"
    @mouseenter.stop="mouseEnter"
  >
    <div class="start">
      <v-checkbox class="checkbox" touch-target="wrapper" :checked="checked" @click.stop="toggle" />
      <field-id :id="index + 1" class="number" :raw="item" />
    </div>
    <div v-if="video" class="image">
      <MediaThumbnail class="image-thumb" :src="thumbnail" :thumb-hash="item.thumbHash" scale-down />
    </div>
    <MediaThumbnail v-else class="image" :src="thumbnail" :thumb-hash="item.thumbHash" scale-down />
    <div class="title">{{ displayTitle }}</div>
    <div class="subtitle">
      <span v-if="video || item.size > 0">{{ formatFileSize(item.size) }}</span>
      <span v-if="video">{{ formatDurationMs(video.durationMs) }}</span>
      <a @click.stop.prevent="viewBucket(item.bucketId)">{{ bucketsMap[item.bucketId]?.name }}</a>
      <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
    </div>
    <MediaItemActions :item="item" />
    <div class="time">
      <span v-tooltip="formatDateTime(item.updatedAt)">{{ formatTimeAgo(item.updatedAt) }}</span>
    </div>
  </section>

  <ListItemPhone
    v-else
    :is-selected="selected"
    :is-selecting="selecting"
    :checkbox-checked="checked"
    @click="click"
    @mouseenter.stop="mouseEnter"
    @checkbox-click="toggle"
  >
    <template #image>
      <MediaThumbnail class="image" :src="thumbnail" :thumb-hash="item.thumbHash" />
    </template>
    <template #title>{{ displayTitle }}</template>
    <template #subtitle>
      <div class="subtitle">
        <span v-if="video || item.size > 0">{{ formatFileSize(item.size) }}</span>
        <span v-if="video">{{ formatDurationMs(video.durationMs) }}</span>
        <a @click.stop.prevent="viewBucket(item.bucketId)">{{ bucketsMap[item.bucketId]?.name }}</a>
        <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
      </div>
      <div class="subtitle">{{ formatTimeAgo(item.updatedAt) }}</div>
    </template>
    <template #actions>
      <MediaItemActions :item="item" />
    </template>
  </ListItemPhone>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import { mediaCatalogKey, useMediaItemSelection, type MediaItem } from '@/hooks/media-item'
import { useCompactLayout } from '@/hooks/panel-layout'
import { getFileUrl } from '@/lib/api/file'
import { formatFileSize, formatDateTime, formatDurationMs, formatTimeAgo } from '@/lib/format'
import { mediaDisplayTitle } from '@/lib/media/file-name'

const props = defineProps<{ item: MediaItem; index: number }>()
const compact = useCompactLayout()
const { dataType, bucketsMap, viewBucket } = inject(mediaCatalogKey)!
const { selected, selecting, checked, click, mouseEnter, toggle } = useMediaItemSelection(props)
const video = computed(() => 'durationMs' in props.item ? props.item : undefined)
const displayTitle = computed(() => mediaDisplayTitle(props.item))
const thumbnail = computed(() => getFileUrl(props.item.fileId, '&size=SM&v=' + encodeURIComponent(props.item.updatedAt)))
</script>
