<template>
  <div class="chat-input">
    <div class="textarea-wrapper" @dragenter="fileDragEnter" @dragover="fileDragOver" @dragleave="fileDragLeave" @drop="dropFiles">
      <div v-show="displayDragMask" class="drag-mask">{{ $t('release_to_send_files') }}</div>
      <EmojiTextField
        :model-value="modelValue"
        type="textarea"
        auto-grow
        :rows="1"
        autocomplete="off"
        class="textarea"
        :placeholder="$t('chat_input_hint')"
        @update:model-value="$emit('update:modelValue', $event)"
        @paste="pasteFiles"
        @keydown="onKeyDown"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
      >
        <template v-if="attachments?.length" #header>
          <div class="staged-attachments">
            <ChatDraftAttachment
              v-for="attachment of attachments"
              :key="attachment.id"
              :attachment="attachment"
              :disabled="createLoading"
              @remove="$emit('remove-attachment', attachment.id)"
            />
          </div>
        </template>
        <template #footer>
          <div class="input-toolbar">
            <div class="toolbar-actions">
              <v-icon-button v-tooltip="$t('images')" :aria-label="$t('images')" @click="sendImages">
                <i-material-symbols:image-outline-rounded />
              </v-icon-button>
              <v-icon-button v-tooltip="$t('files')" :aria-label="$t('files')" @click="sendFiles">
                <i-material-symbols:folder-outline-rounded />
              </v-icon-button>
              <v-icon-button v-tooltip="$t('share_folder')" :aria-label="$t('share_folder')" :disabled="createLoading" @click="$emit('share-folder')">
                <i-lucide:folders />
              </v-icon-button>
              <ChatCaptureButton v-if="ChatCaptureButton" @request-capture="$emit('request-capture')" />
              <v-icon-button v-tooltip="'Markdown'" aria-label="Markdown" class="format-toggle" :aria-pressed="format === 'MARKDOWN'" :disabled="createLoading" @click="$emit('toggle-format')">
                <i-material-symbols:markdown-outline-rounded />
              </v-icon-button>
            </div>
            <v-icon-button v-tooltip="$t('send')" :aria-label="$t('send')" class="toolbar-send" :disabled="createLoading || !canSend" @click="handleSend">
              <i-material-symbols:send-outline-rounded />
            </v-icon-button>
          </div>
        </template>
      </EmojiTextField>
    </div>
    <input ref="fileInput" style="display: none" type="file" multiple @change="uploadFilesChanged" />
    <input ref="imageInput" style="display: none" type="file" accept="image/*, video/*" multiple @change="uploadImagesChanged" />
  </div>
</template>

<script setup lang="ts">
import { getFileName } from '@/lib/file-path'
import { computed, defineAsyncComponent, ref } from 'vue'
import type { ChatTextFormat, DraftAttachment, StagedAttachment } from '@/lib/chat/message-draft'
import { isImage, isVideo } from '@/lib/file'
import ChatDraftAttachment from './components/ChatDraftAttachment.vue'

const ChatCaptureButton = __IS_TAURI__ ? defineAsyncComponent(() => import('./components/ChatCaptureButton.vue')) : null

interface Props {
  modelValue: string
  createLoading: boolean
  attachments?: readonly StagedAttachment[]
  format?: ChatTextFormat
}

interface Emits {
  (e: 'update:modelValue', value: string): void
  (e: 'send-message', message: string): void
  (e: 'stage-attachments', items: DraftAttachment[]): void
  (e: 'remove-attachment', id: string): void
  (e: 'toggle-format'): void
  (e: 'request-capture'): void
  (e: 'share-folder'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const fileInput = ref<HTMLInputElement>()
const imageInput = ref<HTMLInputElement>()
const displayDragMask = ref(false)
const isComposing = ref(false)

const canSend = computed(() => !!(props.modelValue.trim() || props.attachments?.length))

function handleSend() {
  if (!props.createLoading && canSend.value) emit('send-message', props.modelValue)
}

function onCompositionStart() {
  isComposing.value = true
}

function onCompositionEnd() {
  isComposing.value = false
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Enter') return
  if (e.isComposing || e.keyCode === 229 || isComposing.value) return
  e.preventDefault()
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) {
    emit('update:modelValue', props.modelValue + '\n')
  } else {
    handleSend()
  }
}

function uploadFilesChanged(e: Event) {
  const files = (e.target as HTMLInputElement).files as FileList
  const items: File[] = []
  for (const item of files) {
    items.push(item)
  }
  emit('stage-attachments', items.map(file => ({ type: 'FILE', file })))
}

function uploadImagesChanged(e: Event) {
  const files = (e.target as HTMLInputElement).files as FileList
  const items: File[] = []
  for (const item of files) {
    items.push(item)
  }
  emit('stage-attachments', items.map(file => ({ type: 'IMAGE', file })))
}

function sendImages() {
  if (__IS_TAURI__) {
    pickImagesViaTauri()
  } else {
    imageInput.value!.value = ''
    imageInput.value!.click()
  }
}

const IMAGE_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  apng: 'image/apng',
  tiff: 'image/tiff',
  tif: 'image/tiff',
  svg: 'image/svg+xml',
}
const VIDEO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp',
  '3gpp': 'video/3gpp',
}
function mimeFromName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() || ''
  return IMAGE_MIME[ext] || VIDEO_MIME[ext] || ''
}

async function pickImagesViaTauri() {
  const { open, readFile } = await import('@/lib/tauri-plugins')
  const selected = await open({
    multiple: true,
    filters: [
      {
        name: 'Media',
        extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'avif', 'apng', 'tiff', 'tif', 'svg', 'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', '3gp', '3gpp'],
      },
    ],
  })
  if (!selected) return
  const paths = (Array.isArray(selected) ? selected : [selected]) as string[]
  const files: File[] = []
  for (const p of paths) {
    const bytes = await readFile(p)
    const name = getFileName(p) || 'file'
    files.push(new File([bytes], name, { type: mimeFromName(name) }))
  }
  if (files.length) {
    emit('stage-attachments', files.map(file => ({ type: 'IMAGE', file })))
  }
}

function sendFiles() {
  fileInput.value!.value = ''
  fileInput.value!.click()
}

function draggingFiles(e: DragEvent) {
  return !!e.dataTransfer?.types.includes('Files')
}

function fileDragEnter(e: DragEvent) {
  if (draggingFiles(e)) {
    displayDragMask.value = true
  }
}

// dragover must be canceled for the drop event to fire at all — a textarea
// accepts text drops natively, but not file drops.
function fileDragOver(e: DragEvent) {
  if (draggingFiles(e)) {
    e.preventDefault()
    displayDragMask.value = true
  }
}

function fileDragLeave(e: DragEvent) {
  // dragleave also fires when the pointer crosses into a child element, so
  // only clear the mask once it really is outside the drop area.
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom
  if (inside) {
    return
  }
  displayDragMask.value = false
}

// Images and videos become image messages (tappable previews), everything
// else a file message — same split the paste handler has always used.
function sendFilesByKind(files: File[]) {
  if (!files.length) return false
  emit('stage-attachments', files.map(file => ({
    type: file.type.startsWith('image/') || file.type.startsWith('video/') || isImage(file.name) || isVideo(file.name) ? 'IMAGE' : 'FILE',
    file,
  })))
  return true
}

function dropFiles(e: DragEvent) {
  displayDragMask.value = false
  const fileList = e.dataTransfer?.files
  if (!fileList?.length) {
    return
  }
  // Only take over the event for files — dropping plain text must still land
  // in the textarea.
  e.preventDefault()
  sendFilesByKind(Array.from(fileList))
}

function pasteFiles(e: ClipboardEvent) {
  const items = e.clipboardData?.items as DataTransferItemList
  if (!items) {
    return
  }
  const files: File[] = []
  for (const item of items) {
    const file = item.kind === 'file' ? item.getAsFile() : null
    if (file) files.push(file)
  }
  if (sendFilesByKind(files)) {
    e.preventDefault()
  }
}
</script>

<style lang="scss" scoped>
.chat-input {
  container-type: inline-size;
}

.textarea-wrapper :deep(.v-text-field) {
  box-sizing: border-box;
  padding: 8px;
  border-radius: 16px;
  background: var(--md-sys-color-surface-container-low);

  &:focus-within {
    background: var(--md-sys-color-surface-container);
  }

  .field-outline {
    display: none;
  }
}

.staged-attachments {
  display: flex;
  overflow-x: auto;
  gap: 8px;
  padding: 4px 8px 8px;
}

.input-toolbar {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--md-sys-color-on-surface-variant);
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.toolbar-actions > :deep(.btn-icon),
.input-toolbar > :deep(.btn-icon) {
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  border-radius: 8px;

  &:focus-visible {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: -2px;
  }

  svg {
    width: 22px;
    height: 22px;
  }
}

.input-toolbar :deep(.format-toggle[aria-pressed="true"]),
.input-toolbar :deep(.format-toggle[aria-pressed="true"]:hover) {
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
}

.input-toolbar :deep(.toolbar-send) {
  flex-shrink: 0;
  border-radius: 16px;
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);

  &:hover:not(:disabled) {
    background: color-mix(in srgb, var(--md-sys-color-primary) 92%, var(--md-sys-color-on-surface));
  }

  &:disabled {
    background: var(--md-sys-color-surface-container-highest);
    color: color-mix(in srgb, var(--md-sys-color-on-surface) 38%, transparent);
  }
}

@container (max-width: 360px) {
  .toolbar-actions {
    gap: 0;
  }

  .input-toolbar {
    gap: 4px;
  }

  .toolbar-actions > :deep(.btn-icon),
  .input-toolbar > :deep(.btn-icon) {
    width: 36px;
    height: 36px;
    flex-basis: 36px;
  }
}
</style>
