import { computed, shallowRef, watch } from 'vue'
import type { FileTask } from '@/lib/api/file-tasks'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { downloadBatches } from '@/lib/transfer-progress'

export function useFileTaskRows(enabled: () => boolean) {
  const rows = shallowRef<FileTask[]>([])
  watch([enabled, getGraphqlContextKey], ([active], _, onCleanup) => {
    if (!active) return
    const unsubscribe = graphqlSubscriptions.subscribe('fileTasksChanged', tasks => {
      rows.value = tasks.filter((task, index) => index < 100 || task.status === 'QUEUED' || task.status === 'RUNNING')
    })
    onCleanup(() => { unsubscribe(); rows.value = [] })
  }, { immediate: true })
  return computed(() => rows.value.filter(task => !downloadBatches.has(task.id)))
}
