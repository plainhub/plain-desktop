import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
vi.mock('@/lib/api/file', () => ({ getFileName: (path: string) => path.split('/').pop() }))
import { useFilesBreadcrumb } from '@/views/files/hooks/useFilesBreadcrumb'
import type { IFileFilter, Volume } from '@/lib/interfaces'
import { getDirectoryBreadcrumbs } from '@/lib/file'

it('builds clickable ancestors inside the selected disk and preserves complete Unicode names', () => {
  const name = '年度工作资料与归档文件夹📁'
  expect(getDirectoryBreadcrumbs(`/media/archive/${name}/Reports`, '/media/archive', 'Archive')).toEqual([
    { path: '/media/archive', name: 'Archive' },
    { path: `/media/archive/${name}`, name },
    { path: `/media/archive/${name}/Reports`, name: 'Reports' },
  ])
  expect(getDirectoryBreadcrumbs('/media/archive', '/media/archive', 'Archive')).toEqual([{ path: '/media/archive', name: 'Archive' }])
  expect(getDirectoryBreadcrumbs('/Users/Shared', '/', 'System disk')).toEqual([
    { path: '/', name: 'System disk' }, { path: '/Users', name: 'Users' }, { path: '/Users/Shared', name: 'Shared' },
  ])
})

it('uses current mount metadata when the route still contains an outdated drive type', () => {
  const filter = { type: 'INTERNAL_STORAGE', rootPath: '/mnt/usb2', parent: '/mnt/usb2' } as IFileFilter
  const storageVolumes = ref([
    { mountPoint: '/', driveType: 'INTERNAL_STORAGE' },
    { mountPoint: '/mnt/usb1', driveType: 'USB_STORAGE' },
    { mountPoint: '/mnt/usb2', driveType: 'USB_STORAGE', name: 'Example Drive', totalBytes: 314e9 },
  ] as Volume[])
  const { breadcrumbPaths } = useFilesBreadcrumb(filter, ref('/mnt/usb2'), storageVolumes, (key) => key)
  expect(breadcrumbPaths.value).toEqual([{ path: '/mnt/usb2', name: 'Example Drive' }])
  storageVolumes.value[2].name = 'Archive'
  expect(breadcrumbPaths.value[0].name).toBe('Archive')
})

it('preserves archive boundaries and complete internal paths in shared breadcrumbs', () => {
  const filter = { type: 'INTERNAL_STORAGE', rootPath: '/archive', parent: '/archive/Backups/photos.zip!zip!/Trips/2026/' } as IFileFilter
  const storageVolumes = ref([{ mountPoint: '/archive', name: 'Archive' }] as Volume[])
  const { breadcrumbPaths } = useFilesBreadcrumb(filter, ref('/archive'), storageVolumes, (key) => key)
  expect(breadcrumbPaths.value).toEqual([
    { path: '/archive', name: 'Archive' },
    { path: '/archive/Backups', name: 'Backups' },
    { path: '/archive/Backups/photos.zip!zip!/', name: 'photos.zip' },
    { path: '/archive/Backups/photos.zip!zip!/Trips/', name: 'Trips' },
    { path: '/archive/Backups/photos.zip!zip!/Trips/2026/', name: '2026' },
  ])
})

it('keeps the Windows drive root and avoids an extra drive-letter breadcrumb', () => {
  expect(getDirectoryBreadcrumbs('d:\\Projects\\Photos', 'D:\\', 'Data (D:)')).toEqual([
    { path: 'D:/', name: 'Data (D:)' },
    { path: 'D:/Projects', name: 'Projects' },
    { path: 'D:/Projects/Photos', name: 'Photos' },
  ])
  expect(getDirectoryBreadcrumbs('d:/Projects/Photos', 'D:\\PROJECTS\\', 'Projects')).toEqual([
    { path: 'D:/PROJECTS', name: 'Projects' },
    { path: 'D:/PROJECTS/Photos', name: 'Photos' },
  ])
})

it('uses the active volume name when Windows routes and storageVolumes use different separators', () => {
  const filter = { type: 'USB_STORAGE', rootPath: 'd:/', parent: 'D:\\Photos' } as IFileFilter
  const storageVolumes = ref([{ mountPoint: 'D:\\', name: 'Archive' }] as Volume[])
  const { breadcrumbPaths } = useFilesBreadcrumb(filter, ref(filter.rootPath), storageVolumes, key => key)
  expect(breadcrumbPaths.value).toEqual([{ path: 'D:/', name: 'Archive' }, { path: 'D:/Photos', name: 'Photos' }])
})
