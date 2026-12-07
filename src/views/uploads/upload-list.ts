import { useTempStore } from '@/stores/temp'
import { computed, ref, watch } from 'vue'
import { fileTasksGQL } from '@/lib/api/query'
import { gqlFetchOp } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { useMainStore } from '@/stores/main'
import { useI18n } from 'vue-i18n'
import { addUploadTask } from '@/lib/upload/upload-queue'
import { sortByName } from '@/lib/array'
import { batchCreatedAt, keyOf, partitionBatches } from '@/lib/upload/batch'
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

  type FileTask = GqlResultType<'fileTasksGQL'>['fileTasks'][number]
  const fileTasks = ref<FileTask[]>([])
  const terminal = (task: FileTask) => task.status === 'DONE' || task.status === 'ERROR'
  watch(() => store.quick, (quick, _, onCleanup) => {
    if (quick !== 'upload') return
    let active = true
    let version = 0
    const refresh = async () => {
      const current = ++version
      try {
        const result = await gqlFetchOp('fileTasksGQL', fileTasksGQL, { offset: 0, limit: 100 }, { fresh: true })
        if (active && current === version) fileTasks.value = result.data?.fileTasks ?? []
      } catch {
        if (active && current === version) fileTasks.value = []
      }
    }
    const unsubscribe = graphqlSubscriptions.subscribe('contentChanged', refresh)
    onCleanup(() => { active = false; unsubscribe(); fileTasks.value = [] })
    void refresh()
  }, { immediate: true })

  const tasks = computed(() => {
    const uploads = partitionBatches(uploadBatches)
    const rows = fileTasks.value.map(task => ({ id: task.id, kind: 'file_task' as const, task }))
    return {
      inProgress: [...uploads.inProgress, ...rows.filter(row => !terminal(row.task))],
      completed: [...uploads.completed, ...rows.filter(row => terminal(row.task))],
    }
  })
  const visibleTasks = computed(() => filterType.value === 'in_progress' ? tasks.value.inProgress : tasks.value.completed)
  const completedCount = computed(() => tasks.value.completed.length)
  const totalCount = computed(() => tasks.value.inProgress.length + tasks.value.completed.length)

  const labels: Record<FileTask['type'], string> = {
    COPY: 'copy', MOVE: 'move_to_folder', TRASH: 'move_to_trash', DELETE: 'delete', RESTORE: 'restore',
    CREATE_ZIP: 'file_task_create_zip', EXTRACT_ZIP: 'file_task_extract_zip',
  }
  const statusLabels: Record<FileTask['status'], string> = {
    QUEUED: 'pending', RUNNING: 'running', DONE: 'completed', ERROR: 'FAILED',
  }
  const taskLabel = (task: FileTask) => t(labels[task.type])
  const taskStatus = (task: FileTask) => t(statusLabels[task.status])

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

  return { store, filterType, types, listItemsRef, visibleTasks, chooseFilterType, getLabel, taskLabel, taskStatus }
}
