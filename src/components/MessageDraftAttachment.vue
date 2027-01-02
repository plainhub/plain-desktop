<template>
  <div class="staged-attachment">
    <button v-if="preview" type="button" class="staged-preview" v-tooltip="file.name" :aria-label="`${$t('preview')}: ${file.name}`" @click="previewMedia">
      <FileThumb v-if="videoFailed" thumb-url="" :extension="getFileExtension(file.name)" />
      <video v-else-if="video" :src="preview" muted playsinline preload="auto" @loadedmetadata="seekThumbnail" @error="videoFailed = true" />
      <img v-else :src="preview" alt="" />
    </button>
    <div v-else class="staged-file" v-tooltip="file.name" role="img" :aria-label="file.name">
      <FileThumb thumb-url="" :extension="getFileExtension(file.name)" />
    </div>
    <span v-if="showSize" class="staged-size" :class="{ warn: sizeWarning }">{{ formatFileSize(file.size) }}</span>
    <v-icon-button type="button" variant="filled" class="remove-attachment" :aria-label="`${$t('remove')}: ${file.name}`" :disabled="disabled" @click="$emit('remove')">
      <i-material-symbols:close-rounded />
    </v-icon-button>
  </div>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import FileThumb from '@/components/files/FileThumb.vue'
import { useOpenMedia } from '@/hooks/open-media'
import { getFileExtension } from '@/lib/api/file'
import { formatFileSize } from '@/lib/format'
import { isImage, isVideo } from '@/lib/file'

const props = defineProps<{ file: File; imageOrigin?: 'attachment'; previewIdentity: string; disabled?: boolean; showSize?: boolean; sizeWarning?: boolean }>()
defineEmits<{ remove: [] }>()
const { file, previewIdentity } = props
const video = isVideo(file.name) || file.type.startsWith('video/')
const videoFailed = ref(false)
const preview = video || isImage(file.name) || file.type.startsWith('image/') ? URL.createObjectURL(file) : ''
const { open } = useOpenMedia()

if (preview) onUnmounted(() => URL.revokeObjectURL(preview))

function seekThumbnail(event: Event) {
  // WebKit may leave a paused video blank until it seeks to a frame.
  const element = event.currentTarget as HTMLVideoElement
  if (element.duration > 0) element.currentTime = Math.min(0.1, element.duration / 2)
}

function previewMedia() {
  const { name, size } = file
  const imageOrigin = video ? undefined : props.imageOrigin
  open(0, [{
    name, size, src: preview, path: imageOrigin ? '' : preview, previewIdentity, imageOrigin,
    durationMs: 0, viewOriginImage: true, isFromChat: true,
  }], true)
}
</script>

<style scoped>
.staged-attachment {
  position: relative;
  flex: none;
  padding: 8px 8px 0 0;
}
.staged-preview, .staged-file {
  display: flex;
  align-items: center;
  width: 56px;
  height: 56px;
  border-radius: 8px;
  background: var(--md-sys-color-surface-container);
}
.staged-preview {
  padding: 0;
  border: 0;
  cursor: pointer;
}
.staged-preview img, .staged-preview video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: inherit;
}
.staged-file, .staged-preview {
  justify-content: center;
}
.staged-file :deep(img), .staged-preview :deep(img.svg) { width: 32px; height: 32px; }
.staged-size {
  position: absolute;
  inset: auto 8px 0 0;
  padding: 0 4px;
  border-radius: 0 0 8px 8px;
  background: var(--md-sys-color-surface-container-highest);
  color: var(--md-sys-color-on-surface-variant);
  text-align: center;
  font-size: 0.625rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
.staged-size.warn {
  color: var(--md-sys-color-error);
}
.btn-icon.remove-attachment {
  position: absolute;
  inset: 0 0 auto auto;
  width: 24px;
  height: 24px;
  padding: 4px;
}
.btn-icon.remove-attachment :deep(svg) { width: 16px; height: 16px; }
</style>
