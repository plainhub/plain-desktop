import { onMounted, ref } from 'vue'
import { bindGraphqlClient, getGraphqlContextKey } from '@/lib/api/gql-client'
import { preferencesQuery, set } from '@/lib/prefs/core'
import { addRecentDirectory, recentDirectoryLimit } from '@/lib/recent-directories'

const key = 'recent_selected_dirs'

export function useRecentSelectedDirs(loadOnMount = true, destination?: ReturnType<typeof bindGraphqlClient>) {
  const recentDirs = ref<string[]>([])
  let context: string
  let loaded: Promise<boolean> | undefined

  function load() {
    const owner = getGraphqlContextKey()
    context = owner
    recentDirs.value = []
    const request = destination ?? bindGraphqlClient()
    loaded = request<{ prefs: Record<string, unknown> }>(preferencesQuery, { keys: [key] }).then(result => {
      if (result.errors?.length || owner !== getGraphqlContextKey()) return false
      const value = result.data?.prefs?.[key]
      recentDirs.value = Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string').slice(0, recentDirectoryLimit) : []
      return true
    }).catch(error => {
      console.error('Read recent directories failed', error)
      return false
    })
    return loaded
  }
  if (loadOnMount) onMounted(load)

  async function remember(path: string) {
    if (!await loaded || context !== getGraphqlContextKey()) return
    const next = addRecentDirectory(recentDirs.value, path)
    recentDirs.value = next
    await (destination ? set(key, next, destination) : set(key, next)).catch(error => console.error('Save recent directories failed', error))
  }

  return { recentDirs, remember, load }
}
