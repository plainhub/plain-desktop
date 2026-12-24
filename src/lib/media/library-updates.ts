import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { createRefreshScheduler } from '@/lib/refresh-scheduler'
import type { SubscriptionResults } from '@/lib/api/subscription-results'

export type MediaDataType = SubscriptionResults['mediaUpdated']['types'][number]

export function subscribeMediaLibraryUpdates(type: MediaDataType, refresh: () => void, options?: { leading: boolean }): () => void {
  const scheduler = createRefreshScheduler(refresh, options)
  const stop = graphqlSubscriptions.subscribe('mediaUpdated', ({ types }) => {
    if (types.includes(type)) scheduler.schedule()
  })
  return () => { stop(); scheduler.dispose() }
}

export function subscribeMediaCatalogUpdates(type: MediaDataType, refresh: () => void) {
  const stopMedia = subscribeMediaLibraryUpdates(type, refresh)
  const stopAccess = graphqlSubscriptions.subscribe('accessUpdated', refresh)
  let connected = true
  const stopConnection = graphqlSubscriptions.onConnectionChange(status => {
    if (status === null) return
    if (status && !connected) refresh()
    connected = status
  })
  return () => {
    stopMedia()
    stopAccess()
    stopConnection()
  }
}
