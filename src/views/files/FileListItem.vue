<template>
  <FileItemLayout
    :item="item" :index="index" :is-phone="isPhone"
    :selected="selectedIds.includes(item.id)" :selecting="shiftEffectingIds.includes(item.id)"
    :checked="shiftEffectingIds.includes(item.id) ? shouldSelect : selectedIds.includes(item.id)"
    :class="{ collapsing }"
    @click="handleItemClick($event, item, index, () => !deleting && clickItem(item))"
    @mouseenter="handleMouseOver($event, index)"
    @contextmenu="shareMenu"
    @checkbox-click="toggleSelect($event, item, index)"
  >
    <template #image>
      <div class="image" @click="!deleting && !selectedIds.length && viewItem($event, item)">
        <FileThumb draggable="false"
          :is-dir="item.isDir"
          :thumb-url="thumbUrl"
          :extension="item.extension"
        />
      </div>
    </template>
    
    <template #actions>
      <FileActionButtons
        :item="item"
        :deleting="deleting"
        :can-paste="canPaste"
        :in-zip="inZip"
        @download-dir="$emit('downloadDir', $event)"
        @download-file="$emit('downloadFile', $event)"
        @save-as="$emit('saveAs', $event)"
        @upload-files="$emit('uploadFiles', $event)"
        @upload-dir="$emit('uploadDir', $event)"
        @trash-item="$emit('trashItem', $event)"
        @duplicate-item="$emit('duplicateItem', $event)"
        @cut-item="$emit('cutItem', $event)"
        @copy-item="$emit('copyItem', $event)"
        @paste-item="$emit('pasteItem', $event)"
        @copy-link="$emit('copyLink', $event)"
        @rename-item="$emit('renameItem', $event)"
        @add-to-favorites="$emit('addToFavorites', $event)"
      />
    </template>
  </FileItemLayout>
</template>

<script setup lang="ts">
import { fileThumbUrl, type IFile } from '@/lib/file'
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { useI18n } from 'vue-i18n'
import { contextmenu } from '@/components/contextmenu'

// Extend IFile to include childCount property for directories
interface IFileWithChildren extends IFile {
  childCount?: number
}

interface Props {
  item: IFileWithChildren
  index: number
  selectedIds: string[]
  shiftEffectingIds: string[]
  shouldSelect: boolean
  isPhone: boolean
  canPaste: boolean
  inZip?: boolean
  deleting?: 'row' | 'bulk'
  collapsing?: boolean
  // Functions passed from parent
  handleItemClick: (event: MouseEvent, item: IFile, index: number, callback: () => void) => void
  handleMouseOver: (event: MouseEvent, index: number) => void
  toggleSelect: (event: MouseEvent, item: IFile, index: number) => void
  viewItem: (event: Event, item: IFile) => void
  clickItem: (item: IFile) => void
}

const props = defineProps<Props>()
const { t } = useI18n()

const { urlTokenKey } = storeToRefs(useTempStore())
const thumbUrl = computed(() => fileThumbUrl(urlTokenKey.value, props.item))

const emit = defineEmits<{
  downloadDir: [path: string]
  downloadFile: [path: string]
  saveAs: [item: IFile]
  uploadFiles: [path: string]
  uploadDir: [path: string]
  trashItem: [item: IFile]
  duplicateItem: [item: IFile]
  cutItem: [item: IFile]
  copyItem: [item: IFile]
  pasteItem: [item: IFile]
  copyLink: [item: IFile]
  shareLink: [item: IFile]
  renameItem: [item: IFile]
  addToFavorites: [item: IFile]
}>()

function shareMenu(event: MouseEvent) {
  const { item } = props
  if (props.deleting || !__IS_TAURI__ || item.isDir || props.inZip || props.selectedIds.length > 1 || event.defaultPrevented) return
  event.preventDefault()
  contextmenu({
    x: event.clientX,
    y: event.clientY,
    items: [{ label: t('share_link'), onClick: () => emit('shareLink', item) }],
  })
}
</script>

<style scoped lang="scss">
.file-item.collapsing,
.list-item-phone.collapsing {
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
}
</style>
