<template>
  <MediaItemLayout
    :item="item" :index="index" :title="item.title" :compact="isPhone"
    :selected="selected" :selecting="selecting" :checked="selecting ? shouldSelect : selected"
    @click="handleItemClick($event, item, index, () => play(item))"
    @mouseenter="handleMouseOver($event, index)"
    @checkbox-click="toggleSelect($event, item, index)">
    <template #image>
      <div class="image"><AudioCover :source="item" /></div>
    </template>
    <template #metadata>
      <span v-if="item.artist" class="artist">{{ item.artist }}</span>
      <span>{{ formatFileSize(item.size) }}</span>
      <span class="duration">{{ formatDurationMs(item.durationMs) }}</span>
    </template>
    <template v-if="!isPhone || bucketsMap[item.bucketId] || item.tags.length" #links>
      <a @click.stop.prevent="emit('viewBucket', item.bucketId)">{{ bucketsMap[item.bucketId]?.name }}</a>
      <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
    </template>
    <template v-if="showUpdatedAt" #time>
      <span v-tooltip="formatDateTime(item.updatedAt)" :class="{ time: isPhone }">{{ formatTimeAgo(item.updatedAt) }}</span>
    </template>
    <template #actions><slot name="actions" /></template>
  </MediaItemLayout>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { IAudioWithFileId, IBucket } from '@/lib/interfaces'
import { DataType } from '@/lib/data'
import { formatFileSize, formatDurationMs, formatDateTime, formatTimeAgo } from '@/lib/format'
import AudioCover from '@/components/audio/AudioCover.vue'
import MediaItemLayout from '@/components/media/MediaItemLayout.vue'

interface Props {
  item: IAudioWithFileId
  index: number
  selectedIds: string[]
  shiftEffectingIds: string[]
  shouldSelect: boolean
  isPhone: boolean
  showUpdatedAt: boolean
  bucketsMap: Record<string, IBucket>
  dataType: DataType
  handleItemClick: (event: MouseEvent, item: IAudioWithFileId, index: number, callback: () => void) => void
  handleMouseOver: (event: MouseEvent, index: number) => void
  toggleSelect: (event: MouseEvent, item: IAudioWithFileId, index: number) => void
  play: (item: IAudioWithFileId) => void
}

const props = defineProps<Props>()
const emit = defineEmits<{ viewBucket: [id: string] }>()
const selected = computed(() => props.selectedIds.includes(props.item.id))
const selecting = computed(() => props.shiftEffectingIds.includes(props.item.id))
</script>
