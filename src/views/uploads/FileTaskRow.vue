<template>
  <TaskCard class="file-task">
    <strong class="heading" :class="{ error: task.status === 'ERROR' }">
      <i-material-symbols:check-rounded v-if="task.status === 'DONE'" />
      <i-material-symbols:error-outline-rounded v-else-if="task.status === 'ERROR'" />
      <span class="title" :title="summary.title">{{ summary.title }}</span>
    </strong>
    <div class="line">
      <RawDataPopup :data="task" borderless>
        <template #trigger="{ open, close }">
          <span class="subtitle" role="button" tabindex="0" :aria-label="`${detail} (${rawLabel})`" :aria-expanded="open" aria-haspopup="dialog"
            @keydown.enter.stop.prevent="trigger?.click()" @keydown.space.stop.prevent="trigger?.click()" @keydown.esc.stop="close" ref="trigger">{{ detail }}</span>
        </template>
        {{ detail }}
      </RawDataPopup>
      <span v-if="task.status !== 'DONE'" class="status-badge nowrap" :class="statusTone[task.status]">{{ statusLabel }}</span>
      <VIconButton v-tooltip="actionLabel" :aria-label="actionLabel" :loading="removing" @click.stop="remove">
        <i-material-symbols:close-rounded />
      </VIconButton>
    </div>
    <div v-if="task.error" class="line error">{{ task.error }}</div>
  </TaskCard>
</template>

<script setup lang="ts">
import RawDataPopup from '@/components/RawDataPopup.vue'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import VIconButton from '@/components/base/VIconButton.vue'
import TaskCard from '@/components/TaskCard.vue'
import type { Volume } from '@/lib/interfaces'
import type { FileTask } from '@/lib/api/file-tasks'
import { FILE_TASK_ACTIONS, fileTaskSummary, isFinishedFileTask } from './file-task-presentation'

const props = defineProps<{
  task: FileTask
  volumes: readonly Pick<Volume, 'mountPoint'>[]
  removeTask: (id: string) => Promise<void>
}>()
const trigger = ref<HTMLElement>()
const removing = ref(false)

async function remove() {
  if (removing.value) return
  removing.value = true
  try {
    await props.removeTask(props.task.id)
  } finally {
    removing.value = false
  }
}

const { t } = useI18n()
const statusKeys = { QUEUED: 'pending', RUNNING: 'processing', DONE: '', ERROR: 'FAILED' }

const action = computed(() => t(FILE_TASK_ACTIONS[props.task.type]))
const actionLabel = computed(() => t(isFinishedFileTask(props.task.status) ? 'remove' : 'delete'))
const rawLabel = computed(() => t('session_management.view_raw'))
const paths = computed(() => isFinishedFileTask(props.task.status) && props.task.completedPaths.length
  ? props.task.completedPaths : props.task.sourcePaths)
const summary = computed(() => fileTaskSummary(paths.value, props.volumes))
const detail = computed(() => {
  const count = paths.value.length
  const extra = count > 1 ? t('x_items', count) : summary.value.location
  return extra ? `${action.value} · ${extra}` : action.value
})
const statusLabel = computed(() => t(statusKeys[props.task.status]))
const statusTone = { QUEUED: '', RUNNING: 'warn', DONE: '', ERROR: 'bad' }
</script>
