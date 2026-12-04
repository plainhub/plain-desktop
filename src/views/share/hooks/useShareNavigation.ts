import { computed, ref, type Ref } from 'vue'
import { getDirectoryBreadcrumbs } from '@/lib/file'
import { getDirFromPath } from '@/lib/file-path'

export function useShareNavigation(title: Ref<string>, load: (relativePath: string) => void) {
  const currentPath = ref('/')
  const breadcrumbs = computed(() => getDirectoryBreadcrumbs(currentPath.value, '/', title.value))

  function navigateTo(path: string) {
    if (path === currentPath.value) return
    currentPath.value = path
    load(path)
  }

  function goUp() {
    navigateTo(getDirFromPath(currentPath.value))
  }

  return { currentPath, breadcrumbs, navigateTo, goUp }
}
