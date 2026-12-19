<template>
  <span ref="target" class="task-indicator" :class="{ busy: active }">
    <VIconButton v-tooltip="label" :aria-label="label" class="task-button" :class="{ selected }" @click="zipFailed = false">
      <i-material-symbols:check-rounded v-if="success && !active && !failed" class="success" />
      <slot v-else />
    </VIconButton>
    <VCircularProgress v-if="running" class="ring" :indeterminate="progress === undefined"
      :style="{ '--progress': progress, '--circumference': 40 * Math.PI }" />
    <span v-if="failed" class="badge failed">!</span>
    <span v-else-if="active" :key="active" class="badge">{{ active }}</span>
    <span v-if="progress !== undefined" class="percent">{{ progress }}%</span>
    <Teleport to="body">
      <span ref="receipt" class="transfer-receipt" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path pathLength="1" d="M4 12l5 5L20 6" /></svg>
        {{ t('received') }}
      </span>
    </Teleport>
  </span>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import VIconButton from '@/components/base/VIconButton.vue'
import VCircularProgress from '@/components/base/VCircularProgress.vue'
import { downloadBatches, zipTasks, transferIndicator } from '@/lib/transfer-progress'
import { uploadBatches } from '@/lib/upload/batch-progress'
import { getDesktopClientId } from '@/lib/device/client-id'
import { restoreDownloadRecords, setOwnDownloadClientId } from '@/lib/download-records'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { useTransferFeedback } from '@/hooks/transfer-feedback'

defineProps<{ selected?: boolean }>()

if (__IS_TAURI__) setOwnDownloadClientId(getDesktopClientId())

const { t } = useI18n()
const { target, receipt, accepted } = useTransferFeedback()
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
  if (rows.some(row => row.done !== row.totalFiles && !old.includes(row))) accepted()
})
watch(() => uploadBatches.size, (size, old) => { if (size > old) accepted() })
watch(zips, (rows, old) => {
  if (rows.length > old.length) accepted()
  if (rows.length < old.length && old.some(row => row.status === 'DONE') && !active.value) completed()
}, { flush: 'sync' })
watch(() => zips.value.some(row => row.status === 'ERROR'), failed => {
  if (failed) zipFailed.value = true
}, { flush: 'sync' })
watch(getGraphqlContextKey, () => { zipFailed.value = false })
onUnmounted(() => clearTimeout(timer))
</script>

<style scoped lang="scss">
.task-indicator, .badge {
  display: grid;
  place-items: center;
  border-radius: 999px;
}
.task-indicator {
  position: relative;
  width: 40px;
  height: 40px;
  &.busy { color: var(--md-sys-color-primary); }
}
.task-indicator .ring, .badge, .percent {
  position: absolute;
  pointer-events: none;
}
.task-indicator .ring {
  --size: 40px;
  animation: reveal 240ms 360ms backwards;
}
.badge, .percent {
  font-size: .75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 16px;
  padding: 0 4px;
}
.badge {
  top: -4px;
  right: -4px;
  min-width: 16px;
  height: 16px;
  color: var(--md-sys-color-on-primary);
  background: var(--md-sys-color-primary);
  animation: reveal 320ms cubic-bezier(.2,.75,.24,1);
  &.failed { background: var(--md-sys-color-error); color: var(--md-sys-color-on-error); }
}
.percent {
  bottom: -8px;
  background: var(--md-sys-color-surface);
  border-radius: 4px;
}
.success { color: #248654; }
.transfer-receipt {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  height: 32px;
  border-radius: 12px;
  background: #286d60;
  color: white;
  white-space: nowrap;
  font-size: .8125rem;
  font-weight: 550;
  z-index: 9999;
  pointer-events: none;
  opacity: 0;
  svg { width: 16px; height: 16px; }
  path { fill: none; stroke: currentColor; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1; }
}
@keyframes reveal { from { opacity: 0; transform: scale(.84); } }
@media (prefers-reduced-motion: reduce) {
  .badge, .task-indicator .ring, .ring :deep(.circular), .ring :deep(.path) { animation: none; transition: none; }
  .ring.indeterminate :deep(.path) { stroke-dasharray: 80 200; }
}
</style>
