<template>
  <section
    class="file-item selectable-card"
    :class="{ selected: selectedIds.includes(item.id), selecting: shiftEffectingIds.includes(item.id) }"
    @click.stop="handleItemClick($event, item, index, () => $emit('click'))"
    @mouseenter.stop="handleMouseOver($event, index)"
  >
    <div class="start">
      <v-checkbox :label="(item.fileName) || $t('a11y.select_item')" class="checkbox" touch-target="wrapper" :checked="shiftEffectingIds.includes(item.id) ? shouldSelect : selectedIds.includes(item.id)" @click.stop="toggleSelect($event, item, index)" />
      <field-id :id="index + 1" class="number" :raw="item" />
    </div>

    <div class="image">
      <FileThumb :thumb-url="thumbUrl" :extension="getFileExtension(item.fileName)" />
    </div>

    <div class="title">{{ item.fileName }}</div>

    <div class="subtitle">
      <span>{{ formatFileSize(item.size) }}</span>
      <span v-tooltip="formatDateTime(item.updatedAt)">{{ formatTimeAgo(item.updatedAt) }}</span>
    </div>
    <div class="actions">
      <DownloadButton small @download="handleDownload" />
    </div>
    <FileAudioControls v-if="isAudio(item.fileName)" :path="getAppFilePath(item)" />
  </section>
</template>

<script setup lang="ts">
import { FileAction } from '@/lib/api/file-action'

import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import type { IAppFile } from './useAppFilesData'
import { getAppFilePath } from './useAppFilesData'
import { formatFileSize, formatDateTime, formatTimeAgo } from '@/lib/format'
import { getFileUrl, getFileId, getFileExtension, download } from '@/lib/api/file'
import FieldId from '@/components/FieldId.vue'
import { isAudio, isImage, isVideo } from '@/lib/file'

const props = defineProps<{
  item: IAppFile
  index: number
  selectedIds: string[]
  shiftEffectingIds: string[]
  shouldSelect: boolean
  handleItemClick: (event: MouseEvent, item: IAppFile, index: number, callback: () => void) => void
  handleMouseOver: (event: MouseEvent, index: number) => void
  toggleSelect: (event: MouseEvent, item: IAppFile, index: number) => void
}>()

defineEmits<{ click: [] }>()

const { urlTokenKey } = storeToRefs(useTempStore())
const thumbUrl = computed(() => {
  if (!isImage(props.item.fileName) && !isVideo(props.item.fileName)) return ''
  const fileId = getFileId(urlTokenKey.value, getAppFilePath(props.item))
  return getFileUrl(fileId, '&size=SM')
})

function handleDownload() {
  const path = getAppFilePath(props.item)
  const fileId = getFileId(urlTokenKey.value, path)
  const url = getFileUrl(fileId, '', FileAction.Download)
  download(url, props.item.fileName)
}
</script>

<style lang="scss" scoped>
.image-thumb {
  width: 50px;
  height: 50px;
  object-fit: cover;
  border-radius: 4px;
}
</style>
