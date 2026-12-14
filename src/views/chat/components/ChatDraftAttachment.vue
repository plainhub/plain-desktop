<template>
  <div class="staged-attachment">
    <button v-if="preview" type="button" class="staged-preview" :aria-label="`${$t('preview')}: ${file.name}`" @click="previewMedia">
      <video v-if="video" :src="preview" muted playsinline preload="metadata" />
      <img v-else :src="preview" alt="" />
    </button>
    <div v-else class="staged-file">
      <FileThumb thumb-url="" :extension="getFileExtension(file.name)" />
      <span :title="file.name">{{ file.name }}</span>
    </div>
    <v-icon-button type="button" variant="filled" class="remove-attachment" :aria-label="`${$t('remove')}: ${file.name}`" :disabled="disabled" @click="$emit('remove')">
      <i-material-symbols:close-rounded />
    </v-icon-button>
  </div>
</template>

<script setup lang="ts">
import { onUnmounted } from 'vue'
import FileThumb from '@/components/files/FileThumb.vue'
import { useOpenMedia } from '@/hooks/open-media'
import { getFileExtension } from '@/lib/api/file'
import type { StagedAttachment } from '@/lib/chat/message-draft'
import { isImage, isVideo } from '@/lib/file'

const props = defineProps<{ attachment: StagedAttachment; disabled: boolean }>()
defineEmits<{ remove: [] }>()
const { id, file } = props.attachment
const video = isVideo(file.name) || file.type.startsWith('video/')
const preview = video || isImage(file.name) || file.type.startsWith('image/') ? URL.createObjectURL(file) : ''
const { open } = useOpenMedia()

if (preview) onUnmounted(() => URL.revokeObjectURL(preview))

function previewMedia() {
  const { name, size } = file
  open(0, [{ name, size, src: preview, path: preview, previewIdentity: id, durationMs: 0, viewOriginImage: true, isFromChat: true }], true)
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
  height: 56px;
  border-radius: 8px;
  background: var(--md-sys-color-surface-container);
}
.staged-preview {
  width: 56px;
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
.staged-file {
  gap: 8px;
  padding: 0 16px 0 8px;
}
.staged-file :deep(img) { width: 32px; height: 32px; }
.staged-file span {
  max-width: 144px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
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
