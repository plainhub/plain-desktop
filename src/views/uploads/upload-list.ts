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
import { restoreDownloadRecords } from '@/lib/download-records'
import { batchCreatedAt, keyOf, removeUploadHistory } from '@/lib/upload/batch'
import { registerUploadItems, uploadBatches } from '@/lib/upload/batch-progress'
import { downloadBatches } from '@/lib/transfer-progress'

export function useUploadList() {
  const tempStore = useTempStore()
  const store = useMainStore()
  const { t } = useI18n()
  const filterType = ref('in_progress')
  const types = ['in_progress', 'completed']
  const listItemsRef = ref()

  function chooseFilterType(value: string) {
    filterType.value = value
    listItemsRef.value?.scrollToOffset(0)
  }

  watch(() => downloadBatches.size, (count, previous) => {
    if (count > previous) chooseFilterType('in_progress')
  })

  const fileTasks = ref<FileTask[]>([])
  watch([() => store.quick, getGraphqlContextKey], ([quick], _, onCleanup) => {
    if (quick !== 'upload') return
    void restoreDownloadRecords()
    const unsubscribe = graphqlSubscriptions.subscribe('fileTasksChanged', tasks => {
      fileTasks.value = tasks.slice(0, 100)
    })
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

  const tasks = computed(() => {
    const uploads = Array.from(uploadBatches, ([id, batch]) => ({ id, kind: 'upload_batch' as const, batch }))
    const downloads = [...downloadBatches.values()].map(batch => ({ id: batch.id, kind: 'download_batch' as const, batch }))
    const rows = fileTasks.value.map(task => ({ id: task.id, kind: 'file_task' as const, task }))
    const timeOf = (row: (typeof rows)[number] | (typeof uploads)[number] | (typeof downloads)[number]) => {
      if (row.kind === 'file_task') return Date.parse(row.task.createdAt ?? '') || 0
      if (row.kind === 'download_batch') return row.batch.updatedAt || row.batch.createdAt || 0
      return row.batch.updatedAt || Date.parse(row.batch.createdAt) || 0
    }
    type Row = (typeof rows)[number] | (typeof uploads)[number] | (typeof downloads)[number]
    const inProgress: Row[] = []
    const completed: Row[] = []
    for (const row of [...downloads, ...uploads, ...rows]) {
      const finished = row.kind === 'file_task' ? isFinishedFileTask(row.task.status) : row.batch.done === row.batch.totalFiles
      if (finished) completed.push(row)
      else inProgress.push(row)
    }
    // Newest first across downloads, uploads and file operations in both tabs.
    // Ties (e.g. records without timestamps) fall back to insertion order, latest inserted first.
    const sequence = new Map<Row, number>()
    downloads.forEach((row, index) => sequence.set(row, index))
    uploads.forEach((row, index) => sequence.set(row, index))
    rows.forEach((row, index) => sequence.set(row, -index))
    const newestFirst = (a: Row, b: Row) => timeOf(b) - timeOf(a) || sequence.get(b)! - sequence.get(a)!
    inProgress.sort(newestFirst)
    completed.sort(newestFirst)
    return { inProgress, completed }
  })

  const successful = computed(() => tasks.value.completed.filter(row => row.kind !== 'file_task' || row.task.status === 'DONE'))
  const canClearCompleted = computed(() => filterType.value === 'completed' && successful.value.length > 0)
  const clearingCompleted = ref(false)

  async function clearCompleted() {
    if (!canClearCompleted.value || clearingCompleted.value) return
    const records = successful.value
    clearingCompleted.value = true
    try {
      if (records.some(row => row.kind === 'file_task')) await removeFileTasks('status:DONE')
      for (const row of records) {
        if (row.kind === 'upload_batch') removeUploadHistory(row.id)
        if (row.kind === 'download_batch') downloadBatches.delete(row.id)
      }
    } catch (error) {
      showActionError(error)
    } finally {
      clearingCompleted.value = false
    }
  }

  const visibleTasks = computed(() => filterType.value === 'in_progress' ? tasks.value.inProgress : tasks.value.completed)

  function getLabel(type: string) {
    const rows = type === 'completed' ? tasks.value.completed : tasks.value.inProgress
    return `${t(type)} (${rows.length})`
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
        }
      }
    },
  )

  return { store, filterType, types, listItemsRef, visibleTasks, chooseFilterType, getLabel, removeFileTask, canClearCompleted, clearingCompleted, clearCompleted }
}
