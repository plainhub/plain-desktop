<template>
  <CollectionItemLayout :kind="kind" :title="name" :compact="compact" :checkbox-label="name" class="page-upload" :class="{ tile: kind === 'grid', done }" :aria-label="name">
    <template #image>
      <div :class="kind === 'doc' ? 'doc-icon' : 'image image-container'">
        <video v-if="preview === 'video' && !unavailable" :src="url" muted playsinline preload="metadata" @error="unavailable = true" />
        <FileThumb v-else :thumb-url="unavailable ? '' : url" :extension="extension" />
      </div>
    </template>
    <template #metadata>
      <div v-if="failed" class="failure">
        <span :title="uploadErrorText(t, item.error)">{{ t('upload_failed') }}</span>
        <div>
          <v-icon-button v-tooltip="t('retry')" :aria-label="t('retry')" @click="retryUploadTask(item.id)">
            <i-material-symbols:refresh-rounded />
          </v-icon-button>
          <v-icon-button v-tooltip="t('cancel')" :aria-label="t('cancel')" @click="cancel">
            <i-material-symbols:close-rounded />
          </v-icon-button>
        </div>
      </div>
      <div v-else-if="kind === 'grid'" class="overlay" role="progressbar" :aria-label="name" :aria-valuenow="value" :aria-valuetext="label">
        <VCircularProgress class="ring" :indeterminate="value === undefined" :style="{ '--progress': value, '--circumference': 40 * Math.PI }" />
        <span>{{ label }}</span>
      </div>
      <TransferProgress v-else :label="name" :value="value" :paused="paused">
        <span v-if="value === undefined || paused || done" class="status">{{ label }}</span>
      </TransferProgress>
    </template>
  </CollectionItemLayout>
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
import CollectionItemLayout from './CollectionItemLayout.vue'
import TransferProgress from './TransferProgress.vue'

const props = defineProps<{ item: IUploadItem; kind: 'grid' | 'media' | 'file' | 'doc'; compact?: boolean; preview?: 'image' | 'video' }>()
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
  --transfer-color: var(--md-sys-color-primary);
  --track: var(--md-sys-color-surface-container-highest);
  min-width: 0;
  font-variant-numeric: tabular-nums;
  video, :deep(.image-thumb) { width: 100%; height: 100%; object-fit: cover; }
}
.progress-row, .failure {
  flex: 1;
  min-width: 0;
}
.page-upload .progress-row {
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-content: center;
  :deep(progress) { grid-column: 1; grid-row: 1; }
}
.doc-item .progress-row { margin-inline-end: 16px; }
.status {
  font-size: .875rem;
  color: var(--md-sys-color-on-surface-variant);
}
.failure {
  display: flex;
  align-items: center;
  color: var(--md-sys-color-error);
}
.tile {
  border-radius: 8px;
  background: var(--md-sys-color-surface-container);
  .image { width: 100%; height: 100%; display: grid; place-items: center; }
  :deep(.svg) { width: 48px; height: 48px; }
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
