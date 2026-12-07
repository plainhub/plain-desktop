<template>
  <VListItem :title="summary.title">
    <template #subtitle>
      <VDropdown
        v-model="rawOpen"
        borderless
        role="button"
        tabindex="0"
        :aria-label="`${detail} (${rawLabel})`"
        :aria-expanded="rawOpen"
        aria-haspopup="dialog"
        @keydown.enter.stop.prevent="rawOpen = !rawOpen"
        @keydown.space.stop.prevent="rawOpen = !rawOpen"
        @keydown.esc.stop="rawOpen = false"
      >
        <template #trigger>{{ detail }}</template>
        <pre class="view-raw" role="dialog" :aria-label="$t('session_management.view_raw')" tabindex="0" @keydown.esc.stop="rawOpen = false">{{ task }}</pre>
      </VDropdown>
      <template v-if="task.error"><br />{{ task.error }}</template>
    </template>
    <template #end>
      <span v-if="task.status !== 'DONE'" class="status-badge nowrap" :class="statusTone[task.status]">{{ statusLabel }}</span>
      <VIconButton v-if="isFinishedFileTask(task.status)" v-tooltip="$t('remove')" :aria-label="$t('remove')" :loading="removing" @click.stop="remove">
        <i-material-symbols:close-rounded />
      </VIconButton>
    </template>
  </VListItem>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import VListItem from '@/components/base/VListItem.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import type { Volume } from '@/lib/interfaces'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { FILE_TASK_ACTIONS, fileTaskSummary, isFinishedFileTask } from './file-task-presentation'

const props = defineProps<{
  task: GqlResultType<'fileTasksGQL'>['fileTasks'][number]
  volumes: readonly Pick<Volume, 'mountPoint'>[]
  removeTask: (id: string) => Promise<void>
}>()
const rawOpen = ref(false)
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
const statusKeys = { QUEUED: 'pending', RUNNING: 'running', DONE: '', ERROR: 'FAILED' }

const action = computed(() => t(FILE_TASK_ACTIONS[props.task.type]))
const rawLabel = computed(() => t('session_management.view_raw'))
const summary = computed(() => fileTaskSummary(props.task.completedPaths, props.volumes))
const detail = computed(() => {
  const count = props.task.completedPaths.length
  const extra = count > 1 ? t('x_items', count) : summary.value.location
  return extra ? `${action.value} · ${extra}` : action.value
})
const statusLabel = computed(() => t(statusKeys[props.task.status]))
const statusTone = { QUEUED: '', RUNNING: 'warn', DONE: '', ERROR: 'bad' }
</script>
