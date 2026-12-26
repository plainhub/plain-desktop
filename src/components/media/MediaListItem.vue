<template>
  <CollectionItemLayout
    :item="item" :index="index" :title="displayTitle" :checkbox-label="displayTitle || mediaFileName(item)" :compact="compact"
    :selected="selected" :selecting="selecting" :checked="checked"
    @click="click" @mouseenter="mouseEnter" @checkbox-click="toggle">
    <template #image>
      <div class="image image-container">
        <MediaThumbnail class="image-thumb" :src="thumbnail" :thumb-hash="item.thumbHash" />
      </div>
    </template>
    <template #metadata>
      <span v-if="video || item.size > 0">{{ formatFileSize(item.size) }}</span>
      <span v-if="video">{{ formatDurationMs(video.durationMs) }}</span>
      <a @click.stop.prevent="viewBucket(item.bucketId)">{{ bucketsMap[item.bucketId]?.name }}</a>
      <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
    </template>
    <template #actions><MediaItemActions :item="item" /></template>
    <template #time>
      <template v-if="compact">{{ formatTimeAgo(item.updatedAt) }}</template>
      <span v-else v-tooltip="formatDateTime(item.updatedAt)">{{ formatTimeAgo(item.updatedAt) }}</span>
    </template>
  </CollectionItemLayout>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import CollectionItemLayout from '@/components/CollectionItemLayout.vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import { useMediaItem, type MediaItem } from '@/hooks/media-item'
import { useCompactLayout } from '@/hooks/panel-layout'
import { formatFileSize, formatDateTime, formatDurationMs, formatTimeAgo } from '@/lib/format'
import { mediaDisplayTitle, mediaFileName } from '@/lib/media/file-name'

const props = defineProps<{ item: MediaItem; index: number }>()
const compact = useCompactLayout()
const { catalog: { dataType, bucketsMap, viewBucket }, video, thumbnail, selected, selecting, checked, click, mouseEnter, toggle } = useMediaItem(props)
const displayTitle = computed(() => mediaDisplayTitle(props.item))
</script>
