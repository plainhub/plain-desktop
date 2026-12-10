<template>
  <FileItemLayout
    :item="item" :index="index" :is-phone="isPhone"
    :selected="selectedIds.includes(item.id)" :selecting="shiftEffectingIds.includes(item.id)"
    :checked="shiftEffectingIds.includes(item.id) ? shouldSelect : selectedIds.includes(item.id)"
    :class="{ deleting, collapsing }"
    @click="handleItemClick($event, item, index, () => clickItem(item))"
    @mouseenter="handleMouseOver($event, index)"
    @contextmenu="shareMenu"
    @checkbox-click="toggleSelect($event, item, index)"
  >
    <template #image>
      <div class="image" @click="!selectedIds.length && viewItem($event, item)">
        <v-circular-progress v-if="deleting" indeterminate :size="24" class="delete-spinner" />
        <FileThumb
          v-else
          :is-dir="item.isDir"
          :thumb-url="thumbUrl"
          :extension="item.extension"
          :thumb-error="imageErrorIds.includes(item.id)"
          :ext-error="extensionImageErrorIds.includes(item.id)"
          :on-thumb-error="() => onImageError(item.id)"
          :on-ext-error="() => onExtensionImageError(item.id)"
        />
      </div>
    </template>
    
    <template #actions>
      <FileActionButtons
        :item="item"
        :can-paste="canPaste"
        :in-zip="inZip"
        @download-dir="downloadDir"
        @download-file="downloadFile"
        @save-as="saveAs"
        @upload-files="uploadFiles"
        @upload-dir="uploadDir"
        @trash-item="trashItem"
        @duplicate-item="duplicateItem"
        @cut-item="cutItem"
        @copy-item="copyItem"
        @paste-item="pasteItem"
        @copy-link="copyLink"
        @rename-item="renameItem"
        @add-to-favorites="addToFavorites"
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
  imageErrorIds: string[]
  extensionImageErrorIds: string[]
  canPaste: boolean
  inZip?: boolean
  deleting?: boolean
  collapsing?: boolean
  // Functions passed from parent
  handleItemClick: (event: MouseEvent, item: IFile, index: number, callback: () => void) => void
  handleMouseOver: (event: MouseEvent, index: number) => void
  toggleSelect: (event: MouseEvent, item: IFile, index: number) => void
  onImageError: (id: string) => void
  onExtensionImageError: (id: string) => void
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
  if (!__IS_TAURI__ || item.isDir || props.inZip || props.selectedIds.length > 1 || event.defaultPrevented) return
  event.preventDefault()
  contextmenu({
    x: event.clientX,
    y: event.clientY,
    items: [{ label: t('share_link'), onClick: () => emit('shareLink', item) }],
  })
}

function downloadDir(path: string) {
  emit('downloadDir', path)
}

function downloadFile(path: string) {
  emit('downloadFile', path)
}

function saveAs(item: IFile) {
  emit('saveAs', item)
}

function uploadFiles(path: string) {
  emit('uploadFiles', path)
}

function uploadDir(path: string) {
  emit('uploadDir', path)
}

function trashItem(item: IFile) {
  emit('trashItem', item)
}

function duplicateItem(item: IFile) {
  emit('duplicateItem', item)
}

function cutItem(item: IFile) {
  emit('cutItem', item)
}

function copyItem(item: IFile) {
  emit('copyItem', item)
}

function pasteItem(item: IFile) {
  emit('pasteItem', item)
}

function copyLink(item: IFile) {
  emit('copyLink', item)
}

function renameItem(item: IFile) {
  emit('renameItem', item)
}

function addToFavorites(item: IFile) {
  emit('addToFavorites', item)
}
</script>

<style scoped lang="scss">
.file-item.deleting,
.list-item-phone.deleting {
  opacity: 0.45;
  pointer-events: none;
}

.file-item.collapsing,
.list-item-phone.collapsing {
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.file-item .image,
.list-item-phone .image {
  position: relative;
}

.delete-spinner {
  position: absolute;
  inset: 0;
  margin: auto;
  opacity: 0;
  animation: delete-spinner-in 0.01s linear 0.2s forwards;
}

@keyframes delete-spinner-in {
  to {
    opacity: 1;
  }
}

</style>