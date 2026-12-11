import { computed, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getDirectoryBreadcrumbs } from '@/lib/file'
import { getDirFromPath } from '@/lib/file-path'

export function useShareNavigation(title: Ref<string>) {
  const route = useRoute()
  const router = useRouter()
  const currentPath = computed(() => typeof route.query.dir === 'string' && route.query.dir.startsWith('/') ? route.query.dir : '/')
  const breadcrumbs = computed(() => getDirectoryBreadcrumbs(currentPath.value, '/', title.value))

  function navigateTo(path: string) {
    if (path === currentPath.value) return
    const query = { ...route.query }
    delete query.preview
    if (path === '/') delete query.dir
    else query.dir = path
    void router.push({ path: route.path, query, hash: route.hash })
  }

  function goUp() {
    navigateTo(getDirFromPath(currentPath.value))
  }

  return { currentPath, breadcrumbs, navigateTo, goUp }
}
