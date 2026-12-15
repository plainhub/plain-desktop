<template>
  <article class="transfer-task" :class="{ 'transfer-upload': upload }">
    <TransferProgress v-if="!finished && !failed && (batch.totalBytes || download)" class="overall" :label="title" :value="batch.totalBytes ? percent(bytes, batch.totalBytes) : undefined" :paused="download?.paused">
      <span class="heading" :title="title">
        <i-material-symbols:upload-rounded v-if="upload" />
        <i-material-symbols:download-rounded v-else />
        <span>{{ title }}</span>
      </span>
    </TransferProgress>
    <strong v-else class="heading" :class="{ error: failed }">
      <i-material-symbols:check-rounded v-if="finished" />{{ title }}
    </strong>
    <div v-if="batch.totalBytes" class="line">
      <span>{{ formatFileSize(bytes) }} / {{ formatFileSize(batch.totalBytes) }}</span>
      <span v-if="!finished && !download?.paused && batch.active.size">{{ formatFileSize(speed) }}/s</span>
    </div>
    <div class="line">
      <component :is="destinationAction ? 'button' : 'span'" v-if="batch.directory" class="destination" :title="batch.directory" v-bind="destinationAction">
        <i-material-symbols:folder-outline-rounded />
        <span dir="auto">{{ batch.directory }}</span>
      </component>
      <v-icon-button v-if="stats?.canPause || (running && !running.paused)" v-tooltip="$t('pause')" :aria-label="$t('pause')" @click="pauseBatch">
        <i-material-symbols:pause-rounded />
      </v-icon-button>
      <v-icon-button v-if="stats?.isPausing" :loading="true" :aria-label="$t('pausing')" />
      <v-icon-button v-if="stats?.canResume || running?.paused" v-tooltip="$t('resume')" class="resume-btn" :aria-label="$t('resume')" @click="download ? controlDownloads(download, 'resume') : resumeUploadsByBatch(batchId)">
        <i-material-symbols:play-arrow-rounded />
      </v-icon-button>
      <v-icon-button v-tooltip="closeLabel" :aria-label="closeLabel" @click="closeTask">
        <i-material-symbols:close-rounded />
      </v-icon-button>
    </div>
    <button v-if="!finished && (!download?.name || failed)" class="line summary" :aria-expanded="expanded" @click="expanded = !expanded">
      <span v-if="failed">{{ $t('completed') }} {{ batch.done }} / {{ batch.totalFiles }}</span>
      <span v-else>{{ $t('completed') }} {{ batch.done }} · {{ $t('in_progress') }} {{ batch.active.size }} · {{ $t('waiting') }} {{ waiting }}</span>
      <i-material-symbols:expand-more-rounded :class="{ expanded }" />
    </button>
    <div v-if="batch.failedItems.length" class="line error">
      <span>{{ $t(upload ? 'upload_failed' : 'download_failed') }} ({{ batch.failedItems.length }})</span>
      <button class="retry" @click="retry()"><i-material-symbols:refresh-rounded />{{ $t('retry') }}</button>
    </div>
    <template v-if="expanded">
      <TransferProgress v-for="file in active" :key="file.id" :label="file.name" :value="percent(file.bytes, file.size)">
        {{ file.name }}
      </TransferProgress>
      <TransferFailedList v-if="batch.failedItems.length" :items="batch.failedItems" @retry="retry" />
    </template>
  </article>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatFileSize } from '@/lib/format'
import { downloadBatches, percent, transferredBytes, transferFileName, type TransferItem, type TransferBatch } from '@/lib/transfer-progress'
import { showActionError } from '@/hooks/show-action-error'
import { revealInFolder } from '@/lib/download-dir'
import { controlDownloads, retryDownloads } from '@/lib/download-batch'
import { batchStatsFromProgress, removeUploadHistory } from '@/lib/upload/batch'
import { setUploadPausing } from '@/lib/upload/batch-progress'
import { pauseUploadsByBatch, resumeUploadsByBatch, retryUploadsByBatch, retryUploadTask } from '@/lib/upload/upload-queue'
import TransferFailedList from './TransferFailedList.vue'
import TransferProgress from './TransferProgress.vue'

const props = defineProps<{ batchId: string; batch: TransferBatch }>()
const { t } = useI18n()
const expanded = ref(false)
const stats = computed(() => 'uploadedBytes' in props.batch ? batchStatsFromProgress(props.batch) : null)
const download = computed(() => 'target' in props.batch ? props.batch : null)
const upload = computed(() => !!stats.value)
const failed = computed(() => props.batch.failedItems.length > 0 && props.batch.done + props.batch.failedItems.length === props.batch.totalFiles)
const finished = computed(() => props.batch.done === props.batch.totalFiles)
const running = computed(() => !finished.value && !failed.value ? download.value : null)
const closeLabel = computed(() => t(running.value ? 'cancel' : 'remove'))
const destinationAction = computed(() => {
  const path = download.value?.lastSavedPath
  return path ? {
    type: 'button',
    'aria-label': t('show_in_folder') + ' ' + props.batch.directory,
    onClick: () => revealInFolder(path).catch(showActionError),
  } : null
})
const bytes = computed(() => transferredBytes(props.batch))
const waiting = computed(() => {
  const batch = props.batch
  return batch.totalFiles - batch.done - batch.active.size - batch.failedItems.length
})
const title = computed(() => {
  const batch = props.batch
  const label = 'label' in batch ? batch.label : 'files'
  if (running.value?.name && !running.value.paused) return running.value.name
  const status = running.value?.paused ? t('paused')
    : failed.value ? t(upload.value ? 'upload' : 'download')
    : stats.value ? t(`upload_status.${stats.value.status}`)
    : finished.value ? t('download') + ' · ' + t('completed') : t('downloading')
  if (download.value?.name) return `${status} · ${download.value.name}`
  return `${status} · ${t('page_title.' + label)} (${batch.totalFiles})`
})
const active = computed(() => [...props.batch.active.values()].map(item => 'file' in item
  ? { id: item.id, name: transferFileName(item), bytes: item.uploadedSize, size: item.file.size }
  : item))
const speed = ref(0)
watch(() => !download.value?.paused && props.batch.active.size > 0, (running, _, cleanup) => {
  speed.value = 0
  if (!running || typeof window === 'undefined') return
  let last = bytes.value
  let time = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    speed.value = Math.max(0, Math.round((bytes.value - last) * 1000 / (now - time)))
    last = bytes.value
    time = now
  }, 1000)
  cleanup(() => clearInterval(timer))
}, { immediate: true })

function pauseBatch() {
  if (download.value) return controlDownloads(download.value, 'pause')
  for (const item of pauseUploadsByBatch(props.batchId)) {
    setUploadPausing(item, true)
    setTimeout(() => setUploadPausing(item, false), 1000)
  }
}

function retry(item?: TransferItem) {
  if (item && 'file' in item) retryUploadTask(item.id)
  else if ('target' in props.batch) retryDownloads(props.batch, item)
  else retryUploadsByBatch(props.batchId)
}

function closeTask() {
  if (running.value) return controlDownloads(running.value, 'cancel')
  if (upload.value) removeUploadHistory(props.batchId)
  else downloadBatches.delete(props.batchId)
}
</script>

<style scoped lang="scss">
@use '@/styles/task-item.scss';

.transfer-task {
  --track: color-mix(in srgb, var(--transfer-color) 16%, var(--md-sys-color-surface-container-lowest));
  &:not(.transfer-upload) { --transfer-color: var(--md-sys-color-primary); }
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  margin: 0 16px 16px;
  padding: 16px;
  border-radius: 16px;
  background: var(--md-sys-color-surface-container-low);
  &.transfer-upload { background: color-mix(in srgb, var(--transfer-color) 8%, var(--md-sys-color-surface-container-lowest)); }
  color: var(--md-sys-color-on-surface-variant);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
}
.overall {
  --track-height: 8px;
  gap: 8px;
  :deep(strong) { font-size: 1.375rem; }
}
.line, .heading, .destination, .retry {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  svg { flex: none; width: 20px; height: 20px; }
}
.heading, .destination {
  flex: 1;
  span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
.heading { color: var(--md-sys-color-on-surface); font-size: 1rem; font-weight: 600; }
.line { justify-content: space-between; }
.summary, .retry, button.destination {
  border: 0;
  padding: 4px 0;
  background: transparent;
  color: var(--transfer-color);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.expanded { transform: rotate(180deg); }
.error { color: var(--md-sys-color-error); }
</style>
