import { beforeEach, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { DataType } from '@/lib/data'
import type { IUploadItem } from '@/stores/temp'
import { useMediaPageUpload } from '@/hooks/media-page-upload'

const state = vi.hoisted(() => ({
  main: { uploadDirs: {} as Record<string, string> },
  picker: vi.fn(),
  saveRecent: vi.fn(),
  storageVolumes: [] as { driveType: string; path: string }[],
  temp: {} as { app: { downloadsDir: string }; uploads: { value: IUploadItem[] } },
}))

vi.mock('@/lib/api/gql-client', () => ({
  getGraphqlContextKey: () => 'fixture',
  bindGraphqlClient: () => async () => ({ data: { prefs: { recent_selected_dirs: ['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h'] } } }),
}))
vi.mock('@/lib/prefs/core', () => ({ preferencesQuery: 'prefs', set: state.saveRecent }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => state.main }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => state.temp }))
vi.mock('@/hooks/files', () => ({ useVolumes: () => ({ storageVolumes: ref(state.storageVolumes) }) }))
vi.mock('@/lib/upload/pick-upload-dir', () => ({ pickUploadDir: state.picker }))

function setup() {
  const page = useMediaPageUpload({
    dataType: DataType.IMAGE, filter: {}, buckets: ref([]),
    fileFilter: () => true, uploadModalId: 'fixture-upload', uploadStorageKey: 'images',
  })
  const fileClick = vi.fn()
  const folderClick = vi.fn()
  page.fileInput.value = { value: '', click: fileClick } as unknown as HTMLInputElement
  page.dirFileInput.value = { value: '', click: folderClick } as unknown as HTMLInputElement
  return { page, fileClick, folderClick }
}

function selection(relativePath = '') {
  const file = new File(['sample'], 'photo.png')
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath })
  return { target: { files: [file] } } as unknown as Event
}

beforeEach(() => {
  state.main = reactive({ uploadDirs: {} as Record<string, string> })
  state.storageVolumes = []
  state.temp = { app: { downloadsDir: "" }, uploads: ref([]) }
  state.picker.mockReset()
  state.saveRecent.mockResolvedValue(undefined)
})

it.each([
  { kind: 'file', relativePath: '', expectedDir: '/photos' },
  { kind: 'folder', relativePath: 'album/photo.png', expectedDir: '/photos/album' },
])('opens the $kind chooser without a default, then resolves the upload destination', async ({ kind, relativePath, expectedDir }) => {
  const { page, fileClick, folderClick } = setup()
  state.picker.mockResolvedValue('/photos')
  expect(page.uploadDir.value).toBe('')
  if (kind === 'file') {
    page.uploadFilesClick()
    expect(fileClick).toHaveBeenCalledOnce()
    expect(folderClick).not.toHaveBeenCalled()
    await page.uploadChanged(selection(relativePath))
  } else {
    page.uploadDirClick()
    expect(folderClick).toHaveBeenCalledOnce()
    expect(fileClick).not.toHaveBeenCalled()
    await page.dirUploadChanged(selection(relativePath))
  }
  expect(state.picker).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'save_location' }))
  expect(state.temp.uploads.value).toMatchObject([{ dir: expectedDir, baseDir: '/photos' }])
})

it('does not enqueue an upload when destination selection is cancelled', async () => {
  const { page } = setup()
  state.picker.mockResolvedValue(undefined)
  page.uploadFilesClick()
  await page.uploadChanged(selection())
  expect(state.picker).toHaveBeenCalledOnce()
  expect(state.temp.uploads.value).toEqual([])
})

it('uses a configured destination without asking again', async () => {
  state.main.uploadDirs.images = '/saved'
  const { page, fileClick } = setup()
  page.uploadFilesClick()
  await page.uploadChanged(selection())
  expect(fileClick).toHaveBeenCalledOnce()
  expect(state.picker).not.toHaveBeenCalled()
  expect(state.temp.uploads.value).toMatchObject([{ dir: '/saved' }])
})

it('displays and uses the device download directory when no media directory is available', async () => {
  state.temp.app.downloadsDir = '/fixture/Downloads'
  const { page } = setup()
  expect(page.uploadDir.value).toBe('/fixture/Downloads')
  page.uploadFilesClick()
  await page.uploadChanged(selection())
  expect(state.temp.uploads.value).toMatchObject([{ dir: '/fixture/Downloads' }])
  expect(state.picker).not.toHaveBeenCalled()
})

it('selects a recent upload destination for this category and uses it on the next upload', async () => {
  state.main.uploadDirs = { images: '/current', docs: '/documents' }
  const { page } = setup()
  await page.uploadMenu.value.load()
  const menu = page.uploadMenu.value
  expect(menu.folders).toEqual(['/current', '/a', '/b', '/c', '/d', '/e', '/f', '/g'])
  await menu.select(2)
  expect(state.main.uploadDirs).toEqual({ images: '/b', docs: '/documents' })
  expect(state.saveRecent).toHaveBeenCalledWith('recent_selected_dirs', ['/b', '/a', '/c', '/d', '/e', '/f', '/g', '/h'])
  menu.onUploadFiles()
  await page.uploadChanged(selection())
  expect(state.temp.uploads.value).toMatchObject([{ dir: '/b' }])
})

it.each([
  ['D:\\Trips\\cover.jpg', 'D:\\Trips'],
  ['D:\\cover.jpg', 'D:\\'],
  ['D:/cover.jpg', 'D:/'],
  ['\\\\server\\share\\Photos\\cover.jpg', '\\\\server\\share\\Photos'],
])('uploads to the selected album containing %s instead of the saved default', async (path, dir) => {
  state.main.uploadDirs.images = 'C:\\Saved'
  const page = useMediaPageUpload({
    dataType: DataType.IMAGE, filter: { bucketId: 'album' }, buckets: ref([{ id: 'album', name: 'Album', itemCount: 1, coverItems: [{ path, updatedAt: '', thumbHash: null }] }]),
    fileFilter: () => true, uploadModalId: 'fixture-upload', uploadStorageKey: 'images',
  })
  await page.uploadChanged(selection())
  expect(state.temp.uploads.value).toMatchObject([{ dir }])
  expect(page.uploadDir.value).toBe(dir)
  expect(page.uploadMenu.value.editable).toBe(false)
})

it.each([
  ['D:\\', 'D:\\DCIM', 'D:\\DCIM\\album'],
  ['//server/share', '//server/share/DCIM', '//server/share/DCIM/album'],
])('keeps the volume root when uploading a folder under %s', async (path, baseDir, dir) => {
  state.storageVolumes = [{ driveType: 'INTERNAL_STORAGE', path }]
  const { page } = setup()
  page.uploadDirClick()
  await page.dirUploadChanged(selection('album/photo.png'))
  expect(state.temp.uploads.value).toMatchObject([{ baseDir, dir }])
})
