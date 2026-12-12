import { expect, it, vi } from 'vitest'
import { createSSRApp, effectScope, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import VolumeCard from '@/components/storage/VolumeCard.vue'
import type { Volume } from '@/lib/interfaces'
const state = vi.hoisted(() => ({ storageVolumes: null as any, favorites: null as any }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { developerMode: false } }) }))
vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
vi.mock('@/plugins/router', () => ({ default: { currentRoute: ref({ path: '/files', fullPath: '/files', query: {} }) }, replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({
  t: (key: string, values?: { free: string; total: string }) =>
    key === 'storage_free_total' && values ? `${values.free} / ${values.total}` : key,
}) }))
vi.mock('@/hooks/files', async (original) => ({
  useVolumes: () => ({ storageVolumes: state.storageVolumes }),
  useFavoriteFolders: () => ({ favoriteFolders: state.favorites }),
  useSearch: (await original<typeof import('@/hooks/files')>()).useSearch,
}))
vi.mock('@/lib/api/mutation', () => ({ initMutation: () => ({ mutate: vi.fn(), onDone: vi.fn() }), removeFavoriteFolderGQL: '', setFavoriteFolderAliasGQL: '', setVolumeNameGQL: '' }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
import { useFilesSidebar } from '@/hooks/files-sidebar'
import { decodeBase64, encodeBase64 } from '@/lib/strutil'
import router, { replacePath } from '@/plugins/router'

it('escapes both Windows paths in the App data query sent to the file browser', () => {
  const mountPoint = String.raw`C:\Users\Example\AppData\Roaming\Plain`
  state.storageVolumes = ref([{ mountPoint, driveType: 'APP' }])
  state.favorites = ref([])
  const scope = effectScope()
  try {
    const sidebar = scope.run(() => useFilesSidebar())!
    sidebar.openLink(sidebar.volumeLinks.value[0])
    const url = vi.mocked(replacePath).mock.lastCall![1]
    expect(url).toMatch(/^\/files\?q=/)
    const path = String.raw`C:\\Users\\Example\\AppData\\Roaming\\Plain`
    expect(decodeBase64(url.slice('/files?q='.length))).toBe(`parent:${path} type:APP root_path:${path}`)
  } finally { scope.stop() }
})

it('uses live volume names in sidebar links and favorite paths instead of USB numbering', () => {
  state.storageVolumes = ref([{ mountPoint: '/media/photos', name: 'Photos', driveType: 'USB_STORAGE', totalBytes: 314e9 }] as Volume[])
  state.favorites = ref([{ rootPath: '/media/photos', fullPath: '/media/photos/Trips', alias: '' }])
  const scope = effectScope()
  const sidebar = scope.run(() => useFilesSidebar())!
  try {
    expect(sidebar.volumeLinks.value[0].title).toBe('Photos')
    expect(sidebar.favoriteLinks.value[0].title).toBe('Photos/Trips')
    state.storageVolumes.value[0].name = 'Archive'
    expect(sidebar.volumeLinks.value[0].title).toBe('Archive')
    expect(sidebar.favoriteLinks.value[0].title).toBe('Archive/Trips')
  } finally { scope.stop() }
})

it('shows the filesystem space reported for mounted volumes, including genuinely full ones', () => {
  state.storageVolumes = ref([
    { id: 'fsuuid:root-id', mountPoint: '/', name: 'armbi_root', driveType: 'SDCARD', totalBytes: 62_230_941_696, usedBytes: 6_115_274_752 },
    { id: 'fsuuid:usb-id', mountPoint: '/mnt/usb1', name: 'USB', driveType: 'USB_STORAGE', totalBytes: 100, usedBytes: 100 },
    { id: 'app', mountPoint: 'app://', driveType: 'APP', totalBytes: null, usedBytes: null },
  ] as Volume[])
  state.favorites = ref([])
  const scope = effectScope()
  const sidebar = scope.run(() => useFilesSidebar())!
  try {
    const links = sidebar.volumeLinks.value
    expect(links.map(({ fullPath }) => fullPath)).toEqual(['/', '/mnt/usb1', 'app://'])
    expect(Math.round(links[0].usedPercent!)).toBe(10)
    expect(links[0].count).toBe('56.1 GB / 62.2 GB')
    expect(links[1].usedPercent).toBe(100)
    expect(links[1].count).toBe('0 B / 100 B')
    expect(links[2]).toMatchObject({ count: 'calculating', showProgress: false })
    expect(links[2].usedPercent).toBeUndefined()
    state.storageVolumes.value[2].usedBytes = 0
    expect(sidebar.volumeLinks.value[2]).toMatchObject({ count: '0 B', showProgress: false })
    state.storageVolumes.value[2].usedBytes = 1500000
    expect(sidebar.volumeLinks.value[2]).toMatchObject({ count: '1.5 MB', showProgress: false })
  } finally { scope.stop() }
})

it('renders the directory size without a percentage or capacity bar', async () => {
  const app = createSSRApp(VolumeCard, { title: 'Documents', showProgress: false, count: '0 B' })
  app.component('VDropdown', { render: () => null })
  const html = await renderToString(app)
  expect(html).toContain('0 B')
  expect(html).not.toContain('class="progress"')
  expect(html).not.toContain('class="percent"')
})

it('matches Windows favorites by directory boundary and displays their relative path', async () => {
  const initial = router.currentRoute.value
  const rootPath = 'D:\\'
  state.storageVolumes = ref([{ mountPoint: rootPath, name: 'Archive', driveType: 'USB_STORAGE' }])
  state.favorites = ref([{ rootPath: 'd:/', fullPath: 'D:\\Photos\\Trips', alias: '' }])
  const scope = effectScope()
  try {
    router.currentRoute.value = { ...initial, query: { q: encodeBase64('parent:d:/photos/trips/2026') } }
    const sidebar = scope.run(() => useFilesSidebar())!
    expect(sidebar.favoriteLinks.value[0]).toMatchObject({ title: 'Archive/Photos/Trips', type: 'USB_STORAGE', isChecked: true })
    router.currentRoute.value = { ...router.currentRoute.value, fullPath: '/files?q=next', query: { q: encodeBase64('parent:D:/Photos/Trips-old') } }
    await nextTick()
    expect(sidebar.favoriteLinks.value[0].isChecked).toBe(false)
    expect(sidebar.volumeLinks.value[0].isChecked).toBe(true)
  } finally {
    scope.stop()
    router.currentRoute.value = initial
  }
})
