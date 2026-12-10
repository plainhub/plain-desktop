import { useTempStore } from '@/stores/temp'
import { computed, ref, watch } from 'vue'
import { deleteFileTasksGQL } from '@/lib/api/mutation'
import { showActionError } from '@/hooks/show-action-error'
import { isFinishedFileTask } from './file-task-presentation'
import { getGraphqlContextKey, gqlFetchOp } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import type { FileTask } from '@/lib/api/file-tasks'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { useMainStore } from '@/stores/main'
import { useI18n } from 'vue-i18n'
import { addUploadTask } from '@/lib/upload/upload-queue'
import { sortByName } from '@/lib/array'
import { batchCreatedAt, keyOf, partitionBatches, removeUploadHistory } from '@/lib/upload/batch'
import { registerUploadItems, setUploadStatus, uploadBatches } from '@/lib/upload/batch-progress'

export function useUploadList() {
  const tempStore = useTempStore()
  const store = useMainStore()
  const { t } = useI18n()
  const filterType = ref('in_progress')
  const types = ['in_progress', 'completed']
  const listItemsRef = ref()

  function chooseFilterType(value: string) {
    filterType.value = value
    if (listItemsRef.value) listItemsRef.value.scrollTop = 0
  }

  const fileTasks = ref<FileTask[]>([])
  watch([() => store.quick, getGraphqlContextKey], ([quick], _, onCleanup) => {
    if (quick !== 'upload') return
    const unsubscribe = graphqlSubscriptions.subscribe('fileTasksChanged', tasks => { fileTasks.value = tasks.slice(0, 100) })
    onCleanup(() => { unsubscribe(); fileTasks.value = [] })
  }, { immediate: true })

  async function removeFileTasks(query: string) {
    const result = await gqlFetchOp('deleteFileTasksGQL', deleteFileTasksGQL, { query })
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
  }

  async function removeFileTask(id: string) {
    try {
      await removeFileTasks(`ids:${id}`)
    } catch (error) {
      showActionError(error)
    }
  }

  const successfulFileTask = (task: FileTask) => task.status === 'DONE'
  const successfulUploadIds = computed(() => Array.from(uploadBatches)
    .filter(([, batch]) => batch.totalFiles > 0 && batch.done === batch.totalFiles)
    .map(([id]) => id))
  const canClearCompleted = computed(() => filterType.value === 'completed' &&
    (fileTasks.value.some(successfulFileTask) || successfulUploadIds.value.length > 0))
  const clearingCompleted = ref(false)

  async function clearCompleted() {
    if (!canClearCompleted.value || clearingCompleted.value) return
    const uploads = successfulUploadIds.value
    clearingCompleted.value = true
    try {
      if (fileTasks.value.some(successfulFileTask)) {
        await removeFileTasks('status:DONE')
      }
      uploads.forEach(removeUploadHistory)
    } catch (error) {
      showActionError(error)
    } finally {
      clearingCompleted.value = false
    }
  }

  const tasks = computed(() => {
    const uploads = partitionBatches(uploadBatches)
    const rows = fileTasks.value.map(task => ({ id: task.id, kind: 'file_task' as const, task }))
    return {
      inProgress: [...uploads.inProgress, ...rows.filter(row => !isFinishedFileTask(row.task.status))],
      completed: [...uploads.completed, ...rows.filter(row => isFinishedFileTask(row.task.status))],
    }
  })
  const visibleTasks = computed(() => filterType.value === 'in_progress' ? tasks.value.inProgress : tasks.value.completed)
  const completedCount = computed(() => tasks.value.completed.length)
  const totalCount = computed(() => tasks.value.inProgress.length + tasks.value.completed.length)

  function getLabel(type: string) {
    return t(type) + (type === 'completed' ? ` (${completedCount.value})` : ` (${totalCount.value - completedCount.value})`)
  }

  watch(
    () => tempStore.uploads,
    (newUploads) => {
      const created = newUploads.filter((item) => item.status === 'created')
      if (created.length === 0) return
      // Aggregates must exist before the enqueue flips statuses, so the
      // counters observe every transition.
      registerUploadItems(created)
      const batches = new Map<string, typeof newUploads>()
      for (const it of created) {
        const k = keyOf(it)
        const list = batches.get(k)
        if (list) list.push(it)
        else batches.set(k, [it])
      }
      const ordered = sortByName(Array.from(batches.entries()), (e) => batchCreatedAt(e[1]))
      for (const [_, newItems] of ordered) {
        for (const item of newItems) {
          if (item.status !== 'created') continue
          addUploadTask(item, true)
          setUploadStatus(item, 'pending')
        }
      }
    },
  )

  return { store, filterType, types, listItemsRef, visibleTasks, chooseFilterType, getLabel, removeFileTask, canClearCompleted, clearingCompleted, clearCompleted }
}
