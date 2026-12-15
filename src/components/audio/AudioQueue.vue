<template>
  <div class="queue">
    <ul ref="listEl">
      <v-list-item
        v-for="(item, index) in items" :key="item.mediaId ?? item.path"
        class="track" :class="{ dragging: fromIndex === index }" :style="itemStyle(index)"
        :active="item.mediaId === current?.mediaId" clickable
        :title="item.title" :subtitle="item.artist" :value="formatDurationMs(item.durationMs)"
        @click="!suppressClick && $emit('play', item)" @mousedown="fixUserSelect" @pointerdown="start($event, index)"
      >
        <template #start>
          <i-lucide:music v-if="item.mediaId === current?.mediaId" />
          <span v-else>{{ index + 1 }}</span>
        </template>
        <template #end>
          <button
            v-tooltip="$t('remove_from_playlist')" :aria-label="$t('remove_from_playlist')" class="btn-icon"
            @pointerdown.stop @click.stop="$emit('remove', item)">
            <i-material-symbols:close-rounded />
          </button>
        </template>
      </v-list-item>
    </ul>
    <v-outlined-button v-if="items.length < total" :loading="loading" @click="$emit('more')">
      {{ $t('load_more') }}
    </v-outlined-button>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useDragSort } from '@/hooks/use-drag-sort'
import { fixUserSelect } from '@/hooks/text-selection'
import { formatDurationMs } from '@/lib/format'
import type { IAudioItem } from '@/lib/interfaces'

const props = defineProps<{ items: IAudioItem[]; current?: IAudioItem; total: number; loading: boolean }>()
const emit = defineEmits<{ play: [item: IAudioItem]; remove: [item: IAudioItem]; more: []; reorder: [items: IAudioItem[]] }>()
const listEl = ref<HTMLElement>()
const { fromIndex, suppressClick, itemStyle, start } = useDragSort({
  containerRef: listEl,
  itemSelector: '.track',
  onEnd(from, to) {
    const items = [...props.items]
    items.splice(to, 0, ...items.splice(from, 1))
    emit('reorder', items)
  },
})
</script>

<style scoped>
.queue { overflow-y: auto; }
ul { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0 8px 8px; }
li.track {
  gap: 8px;
  padding: 4px 8px;
  min-height: 56px;
  border-radius: 16px;
  user-select: none;
  transition: transform .2s ease;
  color: var(--md-sys-color-on-surface-variant);
  font-variant-numeric: tabular-nums;
}
.track :deep(.start) { cursor: move; }
.track :deep(.value), .track :deep(.start) { font-size: .8125rem; }
.track.active, .track.active :deep(.title) { color: var(--md-sys-color-primary); font-weight: 500; }
.track.dragging { background: var(--md-sys-color-surface-container-high); }
.track .btn-icon:hover { color: var(--md-sys-color-error); }
</style>
