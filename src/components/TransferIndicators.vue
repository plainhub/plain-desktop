<template>
  <VIconButton v-tooltip="label" :aria-label="label" class="task-button" @click="zipFailed = false">
    <span ref="target" class="task-icon" :class="{ busy: active }">
      <VCircularProgress v-if="running" class="ring" :indeterminate="progress === undefined"
        :style="{ '--progress': progress, '--circumference': 40 * Math.PI }" />
      <i-material-symbols:check-rounded v-if="success && !active && !failed" class="success" />
      <slot v-else />
      <span v-if="failed" class="badge failed">!</span>
      <span v-else-if="active" :key="active" class="badge">{{ active }}</span>
      <span v-if="progress !== undefined" class="percent">{{ progress }}%</span>
    </span>
    <Teleport to="body">
      <span ref="flight" aria-hidden="true" class="task-flight">
        <i-material-symbols:folder-zip-outline-rounded v-if="kind === 'zip'" />
        <i-material-symbols:upload-rounded v-else-if="kind === 'upload'" />
        <i-material-symbols:download-rounded v-else />
      </span>
    </Teleport>
  </VIconButton>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import VIconButton from '@/components/base/VIconButton.vue'
import VCircularProgress from '@/components/base/VCircularProgress.vue'
import { downloadBatches, zipTasks, transferIndicator } from '@/lib/transfer-progress'
import { uploadBatches } from '@/lib/upload/batch-progress'
import { getDesktopClientId } from '@/lib/device/client-id'
import { restoreDownloadRecords, setOwnDownloadClientId } from '@/lib/download-records'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import emitter from '@/plugins/eventbus'
import { useTaskFlight } from '@/hooks/task-flight'

if (__IS_TAURI__) setOwnDownloadClientId(getDesktopClientId())

const { t } = useI18n()
const { target, flight, kind, fly } = useTaskFlight()
const batches = computed(() => [...downloadBatches.values(), ...uploadBatches.values()])
const zips = computed(() => {
  const context = getGraphqlContextKey()
  return [...zipTasks.values()].filter(task => task.context === context)
})
const transfers = computed(() => transferIndicator(batches.value, zips.value))
const queued = computed(() => zips.value.filter(task => task.status === 'QUEUED').length)
const packing = computed(() => zips.value.filter(task => task.status === 'RUNNING').length)
const running = computed(() => transfers.value.active)
const active = computed(() => running.value + queued.value)
const zipFailed = ref(false)
const failed = computed(() => zipFailed.value || transfers.value.failures > 0)
const progress = computed(() => transfers.value.progress)
const label = computed(() => {
  const parts = [t('header_actions.uploads')]
  if (packing.value) parts.push(t('file_task_create_zip') + ' × ' + packing.value)
  if (queued.value) parts.push(t('pending') + ' × ' + queued.value)
  if (running.value > packing.value) parts.push(t('in_progress') + ' × ' + (running.value - packing.value))
  if (progress.value !== undefined) parts.push(progress.value + '%')
  if (failed.value) parts.push(t('FAILED'))
  return parts.join(' · ')
})

const success = ref(false)
let timer: ReturnType<typeof setTimeout>
function completed() {
  success.value = true
  clearTimeout(timer)
  timer = setTimeout(() => { success.value = false }, 1400)
}
void restoreDownloadRecords()
watch(() => batches.value.filter(b => b.done !== b.totalFiles), (_, previous) => {
  if (!active.value && previous.some(b => b.done === b.totalFiles)) completed()
})
watch(() => [...downloadBatches.values()], (rows, old) => {
  if (rows.some(row => row.done !== row.totalFiles && !old.includes(row))) fly('download')
})
watch(() => uploadBatches.size, (size, old) => { if (size > old) fly('upload') })
watch(zips, (rows, old) => {
  if (rows.length > old.length) fly('zip')
  if (rows.length < old.length && old.some(row => row.status === 'DONE') && !active.value) completed()
}, { flush: 'sync' })
watch(() => zips.value.some(row => row.status === 'ERROR'), failed => {
  if (failed) zipFailed.value = true
}, { flush: 'sync' })
watch(getGraphqlContextKey, () => { zipFailed.value = false })
const browserDownload = () => fly('download')
onMounted(() => emitter.on('browser_download', browserDownload))
onUnmounted(() => {
  emitter.off('browser_download', browserDownload)
  clearTimeout(timer)
})
</script>

<style scoped lang="scss">
.task-icon, .badge, .task-flight {
  display: grid;
  place-items: center;
  border-radius: 999px;
}
.task-icon {
  position: relative;
  width: 32px;
  height: 32px;
  &.busy { color: var(--md-sys-color-primary); }
}
.task-icon .ring {
  position: absolute;
  --size: 40px;
  pointer-events: none;
}
.badge, .task-flight {
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);
}
.badge {
  position: absolute;
  top: -4px;
  right: -8px;
  font-size: .75rem;
  font-weight: 600;
  min-width: 16px;
  height: 16px;
  animation: pop 320ms ease-out;
  &.failed { background: var(--md-sys-color-error); color: var(--md-sys-color-on-error); }
}
.percent {
  position: absolute;
  bottom: -8px;
  font-size: .75rem;
  font-weight: 600;
  background: var(--md-sys-color-surface);
  border-radius: 4px;
}
.success { color: #248654; }
.task-flight {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 9999;
  pointer-events: none;
  width: 40px;
  height: 40px;
  opacity: 0;
}
@keyframes pop { 50% { transform: scale(1.32); } }
@media (prefers-reduced-motion: reduce) {
  .badge, .ring :deep(.circular), .ring :deep(.path) { animation: none; transition: none; }
  .ring.indeterminate :deep(.path) { stroke-dasharray: 80 200; }
}
</style>
