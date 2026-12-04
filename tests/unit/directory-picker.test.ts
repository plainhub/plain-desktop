import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { Volume } from '@/lib/interfaces'

const query = vi.hoisted(() => ({ files: null as any, loading: null as any, fetch: vi.fn() }))
const subscribe = vi.fn()
const retry = vi.fn()
const volumeSnapshot = ref<Volume[]>([])
const volumesLoading = ref(true)
const volumesError = ref('')
vi.mock('@/hooks/files', () => ({ useVolumes: (enabled: boolean) => {
  subscribe(enabled)
  return { storageVolumes: volumeSnapshot, loading: volumesLoading, error: volumesError, refresh: retry }
} }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/file', () => ({ getFileName: (path: string) => path.split('/').pop() }))
vi.mock('@/lib/api/query', async () => {
  const { ref } = await import('vue')
  return {
    directoryEntriesGQL: 'directoryEntries',
    initLazyQuery: (options: unknown) => {
      query.files = options
      query.loading = ref(false)
      return { loading: query.loading, fetch: query.fetch }
    },
  }
})
import { useDirectoryPicker, type DirectoryPickerVolume } from '@/hooks/directory-picker'

const storageVolumes = [
  { id: 'root', mountPoint: '/', name: 'System disk' },
  { id: 'archive', mountPoint: '/media/archive', name: 'Archive' },
  { id: 'nested', mountPoint: '/media/archive/photos', name: 'Photos' },
] as Volume[]
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  vi.clearAllMocks()
  volumeSnapshot.value = []
  volumesLoading.value = true
  volumesError.value = ''
  scope = effectScope()
  query.fetch.mockImplementation(async () => { query.loading.value = true })
})
afterEach(() => scope.stop())
function create(initialPath = '', volume?: DirectoryPickerVolume) { return scope.run(() => useDirectoryPicker(initialPath, volume))! }
async function loadMounts(snapshot = storageVolumes) { volumeSnapshot.value = snapshot; volumesLoading.value = false; await nextTick() }

it('opens a specified volume directly without loading the volume list and stays inside its root', async () => {
  const picker = create('/media/archive/Reports', { mountPoint: '/media/archive', name: 'Archive' })
  expect(subscribe).toHaveBeenCalledExactlyOnceWith(false)
  expect(picker.loadingVolumes.value).toBe(false)
  expect(picker.rootPath.value).toBe('/media/archive')
  expect(picker.currentDir.value).toBe('/media/archive/Reports')
  expect(query.files.variables().root).toBe('/media/archive/Reports')
  picker.enterDir(picker.rootPath.value)
  expect(picker.currentDir.value).toBe('/media/archive')
  picker.selectDirectory('/media/archive-old/Reports')
  expect(picker.currentDir.value).toBe('/media/archive')
  expect(retry).not.toHaveBeenCalled()
})

it('loads the root directory after initial mount selection even though the displayed path was already root', async () => {
  const picker = create()
  expect(picker.loadingVolumes.value).toBe(true)
  expect(query.fetch).not.toHaveBeenCalled()
  await loadMounts()
  expect(picker.rootPath.value).toBe('/')
  expect(query.files.variables().root).toBe('/')
  expect(query.files.document).toBe('directoryEntries')
  expect(query.fetch).toHaveBeenCalledExactlyOnceWith(undefined, { latest: true })
})

it('selects the deepest matching volume for an initial directory and keeps absolute return paths', async () => {
  const picker = create('/media/archive/photos/Trips/')
  await loadMounts()
  expect(picker.rootPath.value).toBe('/media/archive/photos')
  expect(picker.currentDir.value).toBe('/media/archive/photos/Trips')
  picker.enterDir(picker.rootPath.value)
  expect(picker.currentDir.value).toBe('/media/archive/photos')
})

it('opens a recent directory on another volume without submitting or keeping the previous volume path', async () => {
  const picker = create()
  await loadMounts()
  picker.selectDirectory('/media/archive/Reports')
  expect(picker.rootPath.value).toBe('/media/archive')
  expect(picker.currentDir.value).toBe('/media/archive/Reports')
  picker.selectRoot('/')
  expect(picker.currentDir.value).toBe('/')
  picker.selectDirectory('/media/archive-old/Reports')
  expect(picker.rootPath.value).toBe('/')
  expect(picker.currentDir.value).toBe('/media/archive-old/Reports')
})

it('clears stale folders before fetching the newly selected directory with latest-request semantics', async () => {
  const picker = create()
  await loadMounts()
  query.files.handle({ files: [{ path: '/Users', isDir: true }, { path: '/file.txt', isDir: false }] }, '')
  expect(picker.dirItems.value.map(item => item.path)).toEqual(['/Users'])
  picker.selectRoot('/media/archive')
  await nextTick()
  expect(picker.dirItems.value).toEqual([])
  expect(query.files.variables().root).toBe('/media/archive')
  expect(query.fetch).toHaveBeenLastCalledWith(undefined, { latest: true })
})

it('preserves the user-selected directory when volume names refresh instead of reapplying the initial directory', async () => {
  const picker = create('/media/archive/Reports')
  await loadMounts()
  picker.selectDirectory('/media/archive/photos/Trips')
  volumeSnapshot.value = storageVolumes.map(volume => ({ ...volume, name: 'Renamed volume' }))
  expect(picker.rootPath.value).toBe('/media/archive/photos')
  expect(picker.currentDir.value).toBe('/media/archive/photos/Trips')
  expect(picker.volumes.value.every(volume => volume.name === 'Renamed volume')).toBe(true)
})

it('switches away from a removed root and clears the selection when all storageVolumes are removed', async () => {
  const picker = create('/media/archive/Reports')
  await loadMounts()
  expect(picker.currentDir.value).toBe('/media/archive/Reports')
  await loadMounts([storageVolumes[0]])
  expect(picker.currentDir.value).toBe('/')
  query.files.handle({ files: [{ path: '/Users', isDir: true }] }, '')
  await loadMounts([])
  expect(picker.rootPath.value).toBe('')
  expect(picker.dirItems.value).toEqual([])
})

it('keeps failed listings distinct from selectable empty folders and retries the same directory', async () => {
  const picker = create('/media/archive/Reports')
  await loadMounts()
  query.files.handle(undefined, 'access_denied')
  expect(picker.listingError.value).toBe('access_denied')
  expect(picker.dirItems.value).toEqual([])
  await picker.reload()
  expect(picker.currentDir.value).toBe('/media/archive/Reports')
  expect(picker.listingError.value).toBe('')
  expect(query.files.variables().root).toBe('/media/archive/Reports')
  query.files.handle({ files: [] }, '')
  expect(picker.dirItems.value).toEqual([])
  expect(picker.listingError.value).toBe('')
})

it('retries mount loading before requesting directories after a mount failure', async () => {
  const picker = create()
  volumesLoading.value = false
  volumesError.value = 'NETWORK_ERROR'
  retry.mockImplementationOnce(() => { volumesLoading.value = true })
  expect(picker.loadingVolumes.value).toBe(false)
  expect(picker.listingError.value).toBe('NETWORK_ERROR')
  await picker.reload()
  expect(picker.loadingVolumes.value).toBe(true)
  expect(retry).toHaveBeenCalledOnce()
  expect(query.fetch).not.toHaveBeenCalled()
})

it('opens the correct Windows volume in drive-letter paths from native storageVolumes and listings', async () => {
  const picker = create('d:\\Projects\\Photos')
  await loadMounts([
    { id: 'system', mountPoint: 'C:\\', name: 'System' },
    { id: 'data', mountPoint: 'D:\\', name: 'Data' },
    { id: 'archive', mountPoint: 'E:\\', name: 'Archive' },
    { id: 'nested', mountPoint: 'D:\\Projects\\', name: 'Projects' },
  ] as Volume[])
  expect(picker.rootPath.value).toBe('D:/Projects')
  expect(query.files.variables().root).toBe('D:/Projects/Photos')
  query.files.handle({ files: [{ path: 'd:\\Projects\\Photos\\Album', isDir: true }] }, '')
  expect(picker.dirItems.value.map(item => item.path)).toEqual(['D:/Projects/Photos/Album'])
  picker.enterDir('D:\\Projects\\Photos\\Album')
  expect(picker.currentDir.value).toBe('D:/Projects/Photos/Album')
  picker.selectDirectory('E:/')
  expect(picker.rootPath.value).toBe('E:/')
  expect(query.files.variables().root).toBe('E:/')
  picker.selectDirectory('Z:/Missing')
  expect(picker.currentDir.value).toBe('E:/')
})

it('keeps the current folder when a constrained Windows picker receives another drive or sibling mount', () => {
  const picker = create('D:/Projects/Photos', { mountPoint: 'D:\\Projects\\', name: 'Projects' })
  expect(picker.currentDir.value).toBe('D:/Projects/Photos')
  picker.selectDirectory('D:/Projects-old/Photos')
  picker.enterDir('E:\\Projects\\Photos')
  expect(picker.currentDir.value).toBe('D:/Projects/Photos')
})


it('uses the same mounted volume order for selection as the other storage views', async () => {
  const picker = create()
  await loadMounts([
    { id: 'usb', mountPoint: '/aaa', name: 'USB', driveType: 'USB_STORAGE' },
    { id: 'root', mountPoint: '/', name: 'System disk', driveType: 'SDCARD' },
    { id: 'internal', mountPoint: '/zzz', name: 'Internal', driveType: 'INTERNAL_STORAGE' },
  ] as Volume[])
  expect(picker.volumes.value.map((mount) => mount.id)).toEqual(['root', 'internal', 'usb'])
  expect(picker.rootPath.value).toBe('/')
})

it('opens a Windows share and rejects adjacent shares and parent traversal', async () => {
  const picker = create('\\\\server\\share\\Photos', { name: 'Shared', mountPoint: '\\\\SERVER\\Share\\' })
  expect(picker.currentDir.value).toBe('//server/share/Photos')
  picker.enterDir('\\\\server\\share-old\\Docs')
  picker.enterDir('\\\\server\\share\\..\\Other')
  expect(picker.currentDir.value).toBe('//server/share/Photos')
  picker.enterDir('\\\\server\\share\\Photos\\Trip')
  await nextTick()
  expect(query.files.variables().root).toBe('//server/share/Photos/Trip')
})
