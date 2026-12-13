import { ref } from 'vue'
import { usePageScope } from '@/hooks/page-scope'
import { gqlFetch } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { trashedFileCountGQL } from '@/lib/api/query'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'

export function subscribeFileTrash(refresh: () => Promise<void>) {
  let previous: Set<string> | undefined
  const release = [
    graphqlSubscriptions.subscribe('fileTasksChanged', tasks => {
      const finished = new Set(tasks.filter(task =>
        (task.type === 'TRASH' || task.type === 'RESTORE' || task.type === 'DELETE') &&
        (task.status === 'DONE' || (task.status === 'ERROR' && task.completedPaths.length > 0)),
      ).map(task => task.id))
      const last = previous
      const changed = !last || [...finished].some(id => !last.has(id))
      previous = finished
      if (changed) return refresh()
    }, undefined, () => { previous = undefined }),
    graphqlSubscriptions.subscribe('accessUpdated', refresh),
  ]
  return () => release.forEach(stop => stop())
}

export function useFileTrashCount() {
  const count = ref<number>()
  usePageScope(scope => {
    let version = 0
    function clear() {
      version++
      count.value = undefined
    }
    scope.onDispose(clear)
    scope.onDispose(graphqlSubscriptions.onConnectionChange(connected => {
      if (!connected) clear()
    }))
    scope.onDispose(subscribeFileTrash(async () => {
      clear()
      const request = version
      try {
        const result = await gqlFetch<GqlResultType<'trashedFileCountGQL'>>(trashedFileCountGQL, undefined, { fresh: true })
        if (request === version && !result.errors?.length) count.value = result.data?.trashedFileCount
      } catch (error) {
        if (request === version) console.error('Failed to load file trash count', error)
      }
    }))
  })
  return count
}
