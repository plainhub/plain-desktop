<template>
  <section class="page-upload" :class="{ tile: preview, done }" :aria-label="name" :title="name">
    <template v-if="preview">
      <video v-if="preview === 'video' && !unavailable" :src="url" muted playsinline preload="metadata" @error="unavailable = true" />
      <FileThumb v-else :thumb-url="unavailable ? '' : url" :extension="extension" />
    </template>
    <FileThumb v-else thumb-url="" :extension="extension" />
    <div v-if="failed" class="failure">
      <div class="details">
        <div v-if="!preview" class="name">{{ name }}</div>
        <span :title="uploadErrorText(t, item.error)">{{ t('upload_failed') }}</span>
      </div>
      <div>
        <v-icon-button v-tooltip="t('retry')" :aria-label="t('retry')" @click="retryUploadTask(item.id)">
          <i-material-symbols:refresh-rounded />
        </v-icon-button>
        <v-icon-button v-tooltip="t('cancel')" :aria-label="t('cancel')" @click="cancel">
          <i-material-symbols:close-rounded />
        </v-icon-button>
      </div>
    </div>
    <div v-else-if="preview" class="overlay" role="progressbar" :aria-label="name" :aria-valuenow="value" :aria-valuetext="label">
      <VCircularProgress class="ring" :indeterminate="value === undefined" :style="{ '--progress': value, '--circumference': 40 * Math.PI }" />
      <span>{{ label }}</span>
    </div>
    <TransferProgress v-else :label="name" :value="value" :paused="paused">
      <span class="caption">
        <span class="name">{{ name }}</span>
        <span v-if="value === undefined || paused || done" class="status">{{ label }}</span>
      </span>
    </TransferProgress>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTempStore, type IUploadItem } from '@/stores/temp'
import { getFileExtension } from '@/lib/api/file'
import { percent } from '@/lib/transfer-progress'
import { removeUpload, retryUploadTask } from '@/lib/upload/upload-queue'
import { uploadErrorText } from '@/lib/upload/errors'
import VCircularProgress from './base/VCircularProgress.vue'
import FileThumb from './files/FileThumb.vue'
import TransferProgress from './TransferProgress.vue'

const props = defineProps<{ item: IUploadItem; preview?: 'image' | 'video' }>()
const { t } = useI18n()
const store = useTempStore()
const name = computed(() => props.item.relativePath || props.item.file.name)
const extension = computed(() => getFileExtension(props.item.file.name))
const unavailable = ref(false)
const url = props.preview ? URL.createObjectURL(props.item.file) : ''
onUnmounted(() => { if (url) URL.revokeObjectURL(url) })

const done = computed(() => props.item.status === 'done')
const failed = computed(() => props.item.status === 'error')
const paused = computed(() => props.item.status === 'paused')
const value = computed(() => {
  if (done.value) return 100
  if (props.item.status === 'uploading' || paused.value) return percent(props.item.uploadedSize, props.item.file.size)
  return undefined
})
const label = computed(() => {
  if (props.item.status === 'uploading') return value.value + '%'
  return t('upload_status.' + (props.item.status === 'pending' ? 'created' : props.item.status))
})

function cancel() {
  if (removeUpload(props.item.id)) store.uploads = store.uploads.filter(item => item.id !== props.item.id)
}
</script>

<style scoped lang="scss">
.page-upload {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 72px;
  padding-inline: 8px;
  font-variant-numeric: tabular-nums;
  :deep(.svg) { width: 48px; height: 48px; }
}
.progress-row, .failure, .details {
  flex: 1;
  min-width: 0;
}
.caption {
  display: flex;
  align-items: center;
  gap: 8px;
}
.status {
  margin-inline-start: auto;
  font-size: .875rem;
  color: var(--md-sys-color-on-surface-variant);
}
.failure {
  display: flex;
  align-items: center;
  color: var(--md-sys-color-error);
}
.name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--md-sys-color-on-surface);
}
.tile {
  position: relative;
  justify-content: center;
  background: var(--md-sys-color-surface-container);
  width: 152px;
  height: 152px;
  padding: 0;
  margin-inline-end: 8px;
  border-radius: 8px;
  overflow: hidden;
  video, :deep(.image-thumb) { width: 100%; height: 100%; object-fit: cover; }
  .failure, .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    align-content: center;
    gap: 8px;
    background: rgb(0 0 0 / 52%);
    color: white;
    transition: opacity 200ms ease-out;
  }
  .failure :deep(.btn-icon) { color: inherit; }
  &.done .overlay { opacity: 0; }
}
.ring { --size: 48px; color: inherit; }
@media (prefers-reduced-motion: reduce) {
  .tile .overlay { transition: none; }
}
</style>
