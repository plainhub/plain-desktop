<template>
  <CollectionItemLayout
    :item="item" :index="index" :title="item.title" :compact="isPhone"
    :show-selection="!!selection" :selected="selected" :selecting="selecting" :checked="checked"
    @click="click" @mouseenter="mouseEnter" @checkbox-click="toggle">
    <template #image>
      <div class="image"><AudioCover :source="item" /></div>
    </template>
    <template #metadata>
      <span v-if="item.artist" class="artist">{{ item.artist }}</span>
      <span>{{ formatFileSize(item.size) }}</span>
      <span class="duration">{{ formatDurationMs(item.durationMs) }}</span>
    </template>
    <template v-if="!isPhone || bucketsMap[item.bucketId] || item.tags.length" #links>
      <a @click.stop.prevent="viewBucket(item.bucketId)">{{ bucketsMap[item.bucketId]?.name }}</a>
      <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
    </template>
    <template v-if="showUpdatedAt" #time>
      <span v-tooltip="formatDateTime(item.updatedAt)" :class="{ time: isPhone }">{{ formatTimeAgo(item.updatedAt) }}</span>
    </template>
    <template #actions><slot name="actions" /></template>
  </CollectionItemLayout>
</template>

<script setup lang="ts">
import { useMediaItem } from '@/hooks/media-item'
import type { IAudioWithFileId } from '@/lib/interfaces'
import { formatFileSize, formatDurationMs, formatDateTime, formatTimeAgo } from '@/lib/format'
import AudioCover from '@/components/audio/AudioCover.vue'
import CollectionItemLayout from '@/components/CollectionItemLayout.vue'

const props = defineProps<{ item: IAudioWithFileId; index: number; isPhone: boolean; showUpdatedAt: boolean }>()
const { catalog: { dataType, bucketsMap, viewBucket }, selection, selected, selecting, checked, click, mouseEnter, toggle } = useMediaItem(props)
</script>
