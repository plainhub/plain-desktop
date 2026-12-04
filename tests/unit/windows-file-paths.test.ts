import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { download, getFileExtension, getFileName } from '@/lib/api/file'
import { enrichFile } from '@/lib/file'
import { useFilesBreadcrumb } from '@/views/files/hooks/useFilesBreadcrumb'
import { toastWithAction } from '@/components/toaster'
import { revealInFolder } from '@/lib/download-dir'

vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@/plugins/i18n', () => ({ i18n: { global: { t: (key: string, args?: { dir: string }) => args?.dir ?? key } } }))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: async () => 'C:\\Saved\\report.pdf', revealInFolder: vi.fn() }))

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it.each([
  ['C:\\Folder.v2\\README', 'README', ''],
  ['D:/Photos\\日落.JPG', '日落.JPG', 'jpg'],
  ['\\\\server\\share\\docs\\report.pdf', 'report.pdf', 'pdf'],
  ['/tmp/one\\two.txt', 'one\\two.txt', 'txt'],
  ['app://notes/work.txt', 'work.txt', 'txt'],
])('uses only the final file component of %s', (path, name, extension) => {
  expect(getFileExtension(path)).toBe(extension)
  expect(getFileName(path)).toBe(name)
  expect(enrichFile({ path, size: 1, updatedAt: '', isDir: false })).toMatchObject({ path, name, extension })
})

it('keeps the archive and its containing Windows directories separately clickable', () => {
  const rootPath = 'D:\\'
  const archive = 'D:\\Backups\\photos.zip!zip!/'
  const filter = { type: 'USB_STORAGE', parent: archive + 'Trips/', rootPath, text: '', showHidden: false }
  const { breadcrumbPaths } = useFilesBreadcrumb(filter, ref(rootPath), ref([]), key => key)
  expect(breadcrumbPaths.value).toEqual([
    { name: rootPath, path: 'D:/' }, { name: 'Backups', path: 'D:/Backups' },
    { name: 'photos.zip', path: archive }, { name: 'Trips', path: archive + 'Trips/' },
  ])
})

it('shows the download directory and reveals the original Windows file', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.useFakeTimers()
  download('/fs?id=fixture', 'report.pdf')
  await vi.advanceTimersByTimeAsync(600)
  await vi.dynamicImportSettled()
  expect(toastWithAction).toHaveBeenCalledWith('C:\\Saved', 'show_in_folder', expect.any(Function))
  vi.mocked(toastWithAction).mock.calls[0][2]()
  expect(revealInFolder).toHaveBeenCalledWith('C:\\Saved\\report.pdf')
})

it('uses the directory name for a Windows directory with a trailing separator', () => {
  const path = 'D:\\Photos\\Trips\\'
  expect(enrichFile({ path, size: 0, updatedAt: '', isDir: true })).toMatchObject({ path, name: 'Trips' })
})

it('resolves app resources using the Windows application directory', async () => {
  const { getFinalPath } = await import('@/lib/api/file')
  expect(getFinalPath('D:\\App\\', 'app://notes/photo.jpg')).toBe('D:\\App\\notes\\photo.jpg')
  expect(getFinalPath('D:\\App', 'fid:abcd1234')).toBe('D:\\App\\ab\\cd\\abcd1234')
})
