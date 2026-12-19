import { isLocalMode } from '@/lib/device/local-mode'
import { getGraphqlContextKey } from './gql-client'
import { fileTasksChanged } from './subscription-operations'
import { SubscriptionClient } from './subscription-client'
import type { SubscriptionResults } from './subscription-results'

export type FileTask = SubscriptionResults['fileTasksChanged'][number]
type FileTaskReceipt = Pick<FileTask, 'id' | 'status' | 'error' | 'completedPaths'>

export function waitForFileTask(task: FileTaskReceipt, onProgress?: (status: FileTaskReceipt['status']) => void): Promise<FileTaskReceipt> {
  if (task.status === 'DONE' || task.status === 'ERROR') return Promise.resolve(task)
  const context = getGraphqlContextKey()
  const canReconnect = () => context === getGraphqlContextKey() && !isLocalMode()
  const subscriptions = new SubscriptionClient(undefined, canReconnect)
  return new Promise((resolve, reject) => {
    const releaseConnection = subscriptions.onConnectionChange(connected => {
      if (connected === false && !canReconnect()) fail()
    })
    function stop() {
      releaseConnection()
      releaseTask()
      subscriptions.stop()
    }
    function fail() {
      stop()
      reject(new Error('File task status unavailable'))
    }
    const releaseTask = subscriptions.subscribe('fileTasksChanged', tasks => {
      const current = tasks.find(row => row.id === task.id)
      if (!current) { fail(); return }
      if (current.status === 'DONE' || current.status === 'ERROR') {
        stop()
        resolve(current)
      } else onProgress?.(current.status)
    }, fail)
    subscriptions.setOperations([fileTasksChanged])
    subscriptions.start()
  })
}
