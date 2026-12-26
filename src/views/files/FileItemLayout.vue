<template>
  <CollectionItemLayout
    kind="file" :item="item" :index="index" :compact="isPhone"
    :show-selection="showSelection" :checkbox-label="item.name"
    :selected="selected" :selecting="selecting" :checked="checked"
    @click="emit('click', $event)" @mouseenter="emit('mouseenter', $event)" @checkbox-click="emit('checkboxClick', $event)"
  >
    <template #image><slot name="image" /></template>
    <template #title>
      <button type="button" class="file-name" :aria-label="item.name">{{ item.name }} <OnlinePreviewIcon :name="item.name" :is-dir="item.isDir" /></button>
    </template>
    <template #metadata>
      <slot name="subtitle"><FileItemDetails v-if="'updatedAt' in item" :item="item" /></slot>
    </template>
    <template #actions><slot name="actions" /></template>
    <template #footer><FileAudioControls v-if="!item.isDir && isAudio(item.name)" :path="item.path" /></template>
  </CollectionItemLayout>
</template>

<script lang="ts">
export const fileRowEstimate = (compact: boolean) => compact ? 120 : 80
</script>

<script setup lang="ts">
import CollectionItemLayout from '@/components/CollectionItemLayout.vue'
import { isAudio } from '@/lib/file'
import FileItemDetails, { type FileRow } from './FileItemDetails.vue'

withDefaults(defineProps<{
  item: FileRow | Pick<FileRow, 'path' | 'name' | 'isDir'>
  index: number
  isPhone: boolean
  showSelection?: boolean
  selected?: boolean
  selecting?: boolean
  checked?: boolean
}>(), { showSelection: true })

const emit = defineEmits<{
  click: [event: MouseEvent]
  mouseenter: [event: MouseEvent]
  checkboxClick: [event: MouseEvent]
}>()
</script>

<style scoped>
.file-name {
  border: 0;
  background: none;
  padding: 0;
  text-align: start;
  color: inherit;
  font: inherit;
  white-space: inherit;
  overflow-wrap: anywhere;
  cursor: pointer;
}
</style>
