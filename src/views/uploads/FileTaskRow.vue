<template>
  <VListItem :title="title">
    <template #start>
      <VDropdown v-model="rawOpen" borderless>
        <template #trigger>
          <VIconButton :aria-label="$t('session_management.view_raw')" :aria-expanded="rawOpen" aria-haspopup="dialog">
            <component :is="icon" />
          </VIconButton>
        </template>
        <pre class="view-raw" role="dialog" :aria-label="$t('session_management.view_raw')" tabindex="0" @keydown.esc.stop="rawOpen = false">{{ task }}</pre>
      </VDropdown>
    </template>
    <template v-if="detail || task.error" #subtitle>
      {{ detail }}
      <template v-for="(name, index) in summary.more" :key="index"><br />{{ name }}</template>
      <template v-if="summary.hiddenCount"><br />{{ t('x_items', summary.hiddenCount) }}</template>
      <template v-if="task.error"><br v-if="detail" />{{ task.error }}</template>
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
import IconCopy from '~icons/lucide/copy'
import IconMove from '~icons/lucide/arrow-left-right'
import IconTrash from '~icons/lucide/trash'
import IconDelete from '~icons/lucide/trash-2'
import IconRestore from '~icons/lucide/rotate-ccw'
import IconArchive from '~icons/lucide/archive'
import IconFolderOpen from '~icons/lucide/folder-open'
import VListItem from '@/components/base/VListItem.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { FILE_TASK_ACTIONS, fileTaskSummary, isFinishedFileTask } from './file-task-presentation'

const props = defineProps<{
  task: GqlResultType<'fileTasksGQL'>['fileTasks'][number]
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
const icons = {
  COPY: IconCopy,
  MOVE: IconMove,
  TRASH: IconTrash,
  DELETE: IconDelete,
  RESTORE: IconRestore,
  CREATE_ZIP: IconArchive,
  EXTRACT_ZIP: IconFolderOpen,
}
const statusKeys = { QUEUED: 'pending', RUNNING: 'running', DONE: '', ERROR: 'FAILED' }

const icon = computed(() => icons[props.task.type])
const action = computed(() => t(FILE_TASK_ACTIONS[props.task.type]))
const summary = computed(() => fileTaskSummary(props.task.completedPaths))
const title = computed(() => summary.value.title || action.value)
const detail = computed(() => {
  if (!summary.value.title) return ''
  const count = props.task.completedPaths.length
  const extra = count > 1 ? t('x_items', count) : summary.value.location
  return extra ? `${action.value} · ${extra}` : action.value
})
const statusLabel = computed(() => t(statusKeys[props.task.status]))
const statusTone = { QUEUED: '', RUNNING: 'warn', DONE: '', ERROR: 'bad' }
</script>
