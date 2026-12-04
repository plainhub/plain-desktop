import { expect, it } from 'vitest'
import { ref } from 'vue'
import { useSearch } from '@/hooks/files'
import type { Volume } from '@/lib/interfaces'
import { decodeBase64 } from '@/lib/strutil'
import { useFilesBreadcrumb } from '@/views/files/hooks/useFilesBreadcrumb'

const appData = 'C:\\Users\\Example\\AppData\\Roaming\\Plain'
it.each([
  ['APP', appData, appData, ['app_data']],
  ['INTERNAL_STORAGE', 'C:\\', 'C:\\Users\\Public', ['internal_storage', 'Users', 'Public']],
  ['INTERNAL_STORAGE', 'C:\\', "C:\\Users\\O'Brien\\My Documents", ['internal_storage', 'Users', "O'Brien", 'My Documents']],
])('preserves the Files route and breadcrumbs for %s at %s in %s', (type, rootPath, parent, names) => {
  const { buildQ, parseQ } = useSearch()
  const filter = { type, rootPath, parent, text: '', showHidden: true }
  const restored = { type: '', rootPath: '', parent: '', text: '', showHidden: false }
  parseQ(restored, decodeBase64(buildQ(filter)))
  expect(restored).toEqual(filter)
  const storageVolumes = ref([{ mountPoint: rootPath, driveType: type }] as Volume[])
  const { breadcrumbPaths } = useFilesBreadcrumb(restored, ref(restored.rootPath), storageVolumes, (key) => key)
  expect(breadcrumbPaths.value.map((item) => item.name)).toEqual(names)
})

it.each([
  ['\\\\server\\share\\', '\\\\server\\share\\资料\\Reports'],
  ['/media/archive', '/media/archive/My "Photos"\\2026'],
])('keeps literal separators in %s and %s alongside search filters', (rootPath, parent) => {
  const { buildQ, parseQ } = useSearch()
  const filter = { type: 'USB_STORAGE', rootPath, parent, text: 'docs: a\\b', showHidden: false, fileSize: '>=1024' }
  const restored = { type: '', rootPath: '', parent: '', text: '', showHidden: false }
  parseQ(restored, decodeBase64(buildQ(filter)))
  expect(restored).toEqual(filter)
})
