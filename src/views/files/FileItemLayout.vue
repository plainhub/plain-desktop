<template>
  <section
    v-if="!isPhone"
    class="file-item selectable-card"
    :class="{ selected, selecting }"
    @click.stop="emit('click', $event)"
    @mouseenter.stop="emit('mouseenter', $event)"
  >
    <div v-if="showSelection" class="start">
      <v-checkbox class="checkbox" touch-target="wrapper" :label="item.name" :checked="checked" @click.stop="emit('checkboxClick', $event)" />
      <span class="number"><field-id :id="index + 1" :raw="item" /></span>
    </div>
    <slot name="image" />
    <div class="title">{{ item.name }} <OnlinePreviewIcon :name="item.name" :is-dir="item.isDir" /></div>
    <div class="subtitle">
      <slot name="subtitle"><FileItemDetails v-if="'updatedAt' in item" :item="item" /></slot>
    </div>
    <slot name="actions" />
    <FileAudioControls v-if="!item.isDir && isAudio(item.name)" :path="item.path" />
  </section>
  <ListItemPhone
    v-else
    :is-selected="selected"
    :is-selecting="selecting"
    :show-checkbox="showSelection"
    :checkbox-checked="checked"
    :checkbox-label="item.name"
    @click="emit('click', $event)"
    @mouseenter.stop="emit('mouseenter', $event)"
    @checkbox-click="emit('checkboxClick', $event)"
  >
    <template #image><slot name="image" /></template>
    <template #title>{{ item.name }} <OnlinePreviewIcon :name="item.name" :is-dir="item.isDir" /></template>
    <template #subtitle>
      <slot name="subtitle"><FileItemDetails v-if="'updatedAt' in item" :item="item" /></slot>
    </template>
    <template #actions><slot name="actions" /></template>
    <template #footer><FileAudioControls v-if="!item.isDir && isAudio(item.name)" :path="item.path" /></template>
  </ListItemPhone>
</template>

<script lang="ts">
export const fileRowEstimate = (compact: boolean) => compact ? 120 : 80
</script>

<script setup lang="ts">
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
.list-item-phone {
  margin-block-end: 8px;
}
</style>
