<template>
  <CollectionItemLayout
    kind="doc" :item="item" :index="index" :show-selection="!readOnly"
    :class="{ 'read-only': readOnly }" :selected="selectedIds.includes(item.id)" :selecting="shiftEffectingIds.includes(item.id)"
    :checked="shiftEffectingIds.includes(item.id) ? shouldSelect : selectedIds.includes(item.id)"
    @checkbox-click="toggleSelect?.($event, item, index)"
    :role="readOnly ? 'link' : undefined"
    :tabindex="readOnly ? 0 : undefined"
    @click="handleItemClick ? handleItemClick($event, item, index, () => $emit('open-file', item)) : $emit('open-file', item)"
    @keydown.enter="readOnly && $emit('open-file', item)"
    @mouseenter="handleMouseOver?.($event, index)"
  >
    <template #image>
      <div class="doc-icon">
        <img alt="" :src="`/ficons/${item.extension}.svg`" class="svg" @error="onIconError" />
      </div>
    </template>
    <template #title>
      {{ item.title || getFileName(item.path) }}
      <OnlinePreviewIcon :name="getFileName(item.path)" />
    </template>
    <template v-if="readOnly" #path><div class="doc-path">{{ item.path }}</div></template>
    <template #metadata>
      <span>{{ formatFileSize(item.size) }}</span>
      <span v-tooltip="formatDateTimeFull(item.updatedAt)">{{ formatTimeAgo(item.updatedAt) }}</span>
      <template v-if="!readOnly">
        <a v-if="bucketsMap?.[item.bucketId]" @click.stop.prevent="viewBucket?.(mainStore, item.bucketId)">{{ bucketsMap[item.bucketId]?.name }}</a>
        <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
      </template>
    </template>
    <template #actions>
      <DocActionButtons
        v-if="!readOnly && filter && trashLoading && restoreLoading && trash && restore && deleteItem"
        :item="item"
        :filter="filter"
        :data-type="dataType"
        :tags="tags"
        :trash-loading="trashLoading"
        :restore-loading="restoreLoading"
        :trash="trash"
        :restore="restore"
        :delete-item="deleteItem"
        @download-file="$emit('download-file', $event)"
        @open-file="$emit('open-file', $event)"
        @rename-item="$emit('rename-item', $event)"
        @duplicate-item="$emit('duplicate-item', $event)"
      />
    </template>
  </CollectionItemLayout>
</template>

<script setup lang="ts">
import CollectionItemLayout from '@/components/CollectionItemLayout.vue'
import type { IDoc, IFilter, IBucket, ITag } from '@/lib/interfaces'
import { DataType } from '@/lib/data'
import { formatFileSize, formatDateTimeFull, formatTimeAgo } from '@/lib/format'
import { getFileName } from '@/lib/api/file'
import DocActionButtons from './DocActionButtons.vue'
import OnlinePreviewIcon from '@/components/OnlinePreviewIcon.vue'
import { useMainStore } from '@/stores/main'

const mainStore = useMainStore()

withDefaults(defineProps<{
  item: IDoc
  index: number
  readOnly?: boolean
  selectedIds?: string[]
  shiftEffectingIds?: string[]
  shouldSelect?: boolean
  filter?: IFilter
  dataType?: DataType
  tags?: ITag[]
  trashLoading?: (query: string) => boolean
  restoreLoading?: (query: string) => boolean
  trash?: (dataType: DataType, query: string) => void
  restore?: (dataType: DataType, query: string) => void
  deleteItem?: (item: IDoc) => Promise<boolean>
  bucketsMap?: Record<string, IBucket>
  viewBucket?: (store: any, bucketId: string) => void
  handleItemClick?: (event: MouseEvent, item: IDoc, index: number, callback: () => void) => void
  handleMouseOver?: (event: MouseEvent, index: number) => void
  toggleSelect?: (event: MouseEvent, item: IDoc, index: number) => void
}>(), {
  selectedIds: () => [],
  shiftEffectingIds: () => [],
  tags: () => [],
  dataType: DataType.DOC,
})

defineEmits<{
  'download-file': [path: string]
  'open-file': [item: IDoc]
  'rename-item': [item: IDoc]
  'duplicate-item': [item: IDoc]
}>()

function onIconError(e: Event) {
  const img = e.target as HTMLImageElement
  img.src = '/ficons/default.svg'
}
</script>

<style lang="scss">
.doc-item {
  grid-template-areas:
    'start icon title actions'
    'start icon subtitle actions';
  grid-template-columns: 48px 40px 1fr auto;
  align-items: center;

  &.read-only {
    grid-template-areas:
      'icon title'
      'icon path'
      'icon subtitle';
    grid-template-columns: 40px minmax(0, 1fr);
    padding-inline: 12px;

    .title,
    .doc-path {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .doc-path {
      grid-area: path;
    }
  }

  &:hover { cursor: pointer; }

  .doc-icon {
    grid-area: icon;
    display: flex;
    align-items: center;
    margin-block: 10px 8px;
    .svg { width: 32px; height: 32px; object-fit: contain; }
  }

  .title {
    grid-area: title;
    padding-block-start: 8px;
  }

  .doc-path,
  .subtitle {
    color: var(--md-sys-color-secondary);
    font-size: 0.85rem;
  }

  .subtitle {
    grid-area: subtitle;
    display: flex;
    gap: 12px;
    margin-block-end: 8px;
  }
}
</style>
