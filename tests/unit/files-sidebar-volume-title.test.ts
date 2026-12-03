import { expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { IStorageMount } from '@/lib/interfaces'
const state = vi.hoisted(() => ({ mounts: null as any, favorites: null as any }))
vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
vi.mock('@/plugins/router', () => ({ default: { currentRoute: ref({ path: '/files', fullPath: '/files', query: {} }) }, replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({
  t: (key: string, values?: { free: string; total: string }) =>
    key === 'storage_free_total' && values ? `${values.free} / ${values.total}` : key,
}) }))
vi.mock('@/hooks/files', () => ({ useMounts: () => ({ mounts: state.mounts }), useFavoriteFolders: () => ({ favoriteFolders: state.favorites }), useSearch: () => ({ parseQ: vi.fn() }) }))
vi.mock('@/lib/api/mutation', () => ({ initMutation: () => ({ mutate: vi.fn(), onDone: vi.fn() }), removeFavoriteFolderGQL: '', setFavoriteFolderAliasGQL: '', setMountAliasGQL: '' }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: vi.fn() } }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
import { useFilesSidebar } from '@/hooks/files-sidebar'

it('uses live volume names in sidebar links and favorite paths instead of USB numbering', () => {
  state.mounts = ref([{ mountPoint: '/media/photos', name: 'usb1', driveType: 'USB_STORAGE', disk: { model: 'Example Drive' }, totalBytes: 314e9 }] as IStorageMount[])
  state.favorites = ref([{ rootPath: '/media/photos', fullPath: '/media/photos/Trips', alias: '' }])
  const scope = effectScope()
  const sidebar = scope.run(() => useFilesSidebar())!
  try {
    expect(sidebar.volumeLinks.value[0].title).toBe('Example Drive')
    expect(sidebar.favoriteLinks.value[0].title).toBe('Example Drive/Trips')
    state.mounts.value[0].label = 'Photos'
    expect(sidebar.volumeLinks.value[0].title).toBe('Photos')
    state.mounts.value[0].displayName = 'Archive'
    expect(sidebar.volumeLinks.value[0].title).toBe('Archive')
    expect(sidebar.favoriteLinks.value[0].title).toBe('Archive/Trips')
  } finally { scope.stop() }
})

it('shows the filesystem space reported for mounted volumes, including genuinely full ones', () => {
  state.mounts = ref([
    { id: 'fsuuid:root-id', mountPoint: '/', label: 'armbi_root', driveType: 'SDCARD', totalBytes: 62_230_941_696, usedBytes: 6_115_274_752 },
    { id: 'fsuuid:usb-id', mountPoint: '/mnt/usb1', label: 'USB', driveType: 'USB_STORAGE', totalBytes: 100, usedBytes: 100 },
    { id: 'app', mountPoint: 'app://', driveType: 'APP', totalBytes: 0 },
  ] as IStorageMount[])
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
  } finally { scope.stop() }
})
