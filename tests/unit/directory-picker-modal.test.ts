import { beforeEach, expect, it, vi } from 'vitest'
import { createSSRApp, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import VListItem from '@/components/base/VListItem.vue'
import VTextButton from '@/components/base/VTextButton.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VModal from '@/components/base/VModal.vue'
import VCircularProgress from '@/components/base/VCircularProgress.vue'
import type { DirectoryPickerVolume } from '@/hooks/directory-picker'
import tooltip from '@/plugins/tooltip'

const mock = vi.hoisted(() => ({ push: vi.fn(), picker: null as any, recents: [] as string[], remember: vi.fn() }))
vi.mock('@/lib/api/time-sync', () => ({ wrapWithReplayProtection: (value: string) => value }))
vi.mock('@/hooks/directory-picker', () => ({ useDirectoryPicker: () => mock.picker }))
vi.mock('@/hooks/recent-selected-dirs', () => ({
  useRecentSelectedDirs: () => ({ recentDirs: ref(mock.recents), remember: mock.remember }),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/modal', () => ({ Modal: { EVENT_PROMPT: 'prompt' }, pushModal: mock.push }))

beforeEach(() => {
  vi.clearAllMocks()
  mock.recents = []
  mock.picker = {
    volumes: ref([
      { id: 'root', name: 'System disk', mountPoint: '/', totalBytes: 0 },
      { id: 'archive', name: 'Archive', mountPoint: '/media/archive', totalBytes: 0 },
    ]),
    loadingVolumes: ref(false), rootPath: ref('/media/archive'), currentDir: ref('/media/archive/Reports'),
    listing: ref(false), listingError: ref(''),
    dirItems: ref([{ path: '/media/archive/Reports/Invoices', isSystem: false }]),
    dirName: (path: string) => path.split('/').pop(),
    selectRoot: vi.fn(), selectDirectory: vi.fn(), enterDir: vi.fn(), reload: vi.fn(),
  }
})

async function view(recentDirs: string[] = [], volume?: DirectoryPickerVolume, allowRoot?: boolean, transfer?: { action: 'copy' | 'move'; directories: string[] }) {
  let bindings!: { createFolder(): void; chooseCurrent(): void; cancel(): void; selectDirectory(path: string): void }
  const selected = vi.fn()
  const component = DirectoryPickerModal as any
  mock.recents = recentDirs
  const app = createSSRApp({ ...component, setup(props: unknown, context: unknown) {
    bindings = component.setup(props, context)
    return bindings
  } }, { volume, allowRoot, transfer, onPrompt: selected })
  app.config.globalProperties.$t = (key: string) => key
  app.use(tooltip)
  app.component('VModal', VModal)
  app.component('VListItem', VListItem)
  app.component('VTextButton', VTextButton)
  app.component('VFilledButton', VFilledButton)
  app.component('VCircularProgress', VCircularProgress)
  const context = { teleports: {} as Record<string, string> }
  await renderToString(app, context)
  const html = context.teleports.body
  return { html, bindings, selected }
}

it('shows named volumes and one complete current selection with one explicit confirmation action', async () => {
  const { html } = await view()
  expect(html).toContain('System disk')
  expect(html).toContain('Archive')
  expect(html).toContain('Reports')
  expect(html).toContain('aria-current="page"')
  expect(html).toContain('folder_picker_current')
  expect(html.match(/value="ok"/g)).toHaveLength(1)
  expect(html).toContain('select_this_folder')
  expect(html).toContain('folder_picker_hint')
  expect(html).not.toContain('picker-current__value')
  expect(html).not.toContain('parent_folder')
})

it('emits the unchanged absolute directory only when the user confirms', async () => {
  const { bindings, selected } = await view()
  expect(selected).not.toHaveBeenCalled()
  bindings.chooseCurrent()
  expect(selected).toHaveBeenCalledExactlyOnceWith('/media/archive/Reports')
})

it('shows only the specified volume path without presenting a volume list', async () => {
  const { html } = await view([], { mountPoint: '/media/archive', name: 'Archive' })
  expect(html).toContain('Archive')
  expect(html).toContain('Reports')
  expect(html).toContain('aria-current="page"')
  expect(html).not.toContain('System disk')
  expect(html).not.toContain('browser-sidebar')
  expect(html).not.toContain('aria-pressed')
})

it('opens recent directories for review before confirmation and preserves cancellation', async () => {
  const { html, bindings, selected } = await view(['/media/archive/Backups'])
  expect(html).toContain('recent_folders')
  bindings.selectDirectory('/media/archive/Backups')
  expect(mock.picker.selectDirectory).toHaveBeenCalledExactlyOnceWith('/media/archive/Backups')
  expect(selected).not.toHaveBeenCalled()
  expect(mock.remember).not.toHaveBeenCalled()
  mock.picker.currentDir.value = '/media/archive/Backups'
  bindings.chooseCurrent()
  expect(selected).toHaveBeenCalledExactlyOnceWith('/media/archive/Backups')
  bindings.cancel()
  expect(selected).toHaveBeenLastCalledWith(undefined)
  expect(mock.remember).toHaveBeenCalledExactlyOnceWith('/media/archive/Backups')
})

it.each(['storageVolumes', 'directory', 'failure'])('disables confirmation during %s and hides stale folder rows', async state => {
  mock.picker.loadingVolumes.value = state === 'storageVolumes'
  mock.picker.listing.value = state === 'directory'
  mock.picker.listingError.value = state === 'failure' ? 'access_denied' : ''
  const { html } = await view()
  const confirm = html.match(/<button[^>]*value="ok"[^>]*>/)?.[0]
  expect(confirm).toContain('disabled')
  expect(html).not.toContain('Invoices')
  if (state === 'failure') {
    expect(html).toContain('access_denied')
    expect(html).toContain('retry')
    expect(html).not.toContain('folder_picker_empty')
  }
})

it('labels the volume root and displays ordinary folders without the system-and-apps group', async () => {
  mock.picker.rootPath.value = '/'
  mock.picker.currentDir.value = '/'
  mock.picker.dirItems.value = [{ path: '/System', isSystem: true }, { path: '/Users', isSystem: false }]
  const { html } = await view()
  expect(html).toContain('System disk')
  expect(html).toContain('aria-current="page"')
  expect(html).toContain('Users')
  expect(html).not.toContain('system_and_apps')
  expect(html).not.toContain('title="System"')
  expect(html).not.toContain('aria-expanded')
})

it('shows the empty-folder guidance when only system directories remain', async () => {
  mock.picker.dirItems.value = [{ path: '/System', isSystem: true }]
  const { html } = await view()
  expect(html).toContain('folder_picker_empty')
  expect(html).not.toContain('system_and_apps')
})

it('explains that a folder without children can still be selected', async () => {
  mock.picker.dirItems.value = []
  const { html } = await view()
  expect(html).toContain('folder_picker_empty')
  expect(html.match(/<button[^>]*value="ok"[^>]*>/)?.[0]).not.toContain('disabled')
})


it('shows drive letters and complete paths for identical Windows folder names', async () => {
  mock.picker.volumes.value = [
    { id: 'D', name: 'Data', mountPoint: 'D:\\', totalBytes: 501e9, usedBytes: 88e9 },
    { id: 'E', name: 'Backup', mountPoint: 'E:\\', totalBytes: 931e9, usedBytes: 698e9 },
  ]
  mock.picker.rootPath.value = 'D:/'
  mock.picker.currentDir.value = 'D:/Projects/Photos'
  const { html } = await view(['D:/Projects/Photos', 'E:/Backup/Photos'])
  expect(html).toContain('Data (D:)')
  expect(html).toContain('Backup (E:)')
  expect(html).toContain('Data (D:)/Projects/Photos')
  expect(html).toContain('Backup (E:)/Backup/Photos')
  expect(html).toContain('storage_free_compact')
  expect(html.indexOf('recent_folders')).toBeLessThan(html.indexOf('folder_picker_current'))
})

it.each([
  ['/media/archive/Documents', 'Documents', 'Archive/Documents'],
  ['/media/archive/Images/', 'Images', 'Archive/Images'],
  ['/DATA', 'DATA', 'System disk/DATA'],
  ['/', '/', 'System disk'],
  ['/media/archive', 'archive', 'Archive'],
  ['D:/', 'D:/', 'D:\\'],
])('shows the complete recent directory %s in its subtitle', async (path, name, subtitle) => {
  const { html } = await view([path])
  const row = html.match(/<li[^>]*class="[^"]*recent-item[^"]*"[^>]*>[\s\S]*?<\/li>/)?.[0]
  expect(row).toBeDefined()
  expect(row).toContain(`title="${name}"`)
  const renderedSubtitle = row?.match(/<span class="subtitle" title="([^"]*)"[^>]*>([\s\S]*?)<\/span>/)
  expect(renderedSubtitle?.[1]).toBe(subtitle)
  expect(renderedSubtitle?.[2].replace(/<!--.*?-->/g, '')).toBe(subtitle)
})

it('uses the longest containing volume and its name without matching sibling prefixes', async () => {
  mock.picker.volumes.value.push({ id: 'nested', name: 'Camera', mountPoint: '/media/archive/photos', totalBytes: 0 })
  const { html } = await view(['/media/archive/photos/Trips', '/media/archive/photos-old/Trips'])
  expect(html).toContain('Camera/Trips')
  expect(html).toContain('Archive/photos-old/Trips')
  expect(html).not.toContain('Archive/photos/Trips')
})

it('uses the supplied fixed-volume display name and filters outside recent directories', async () => {
  mock.picker.volumes.value = []
  const { html } = await view(['/media/archive/Reports', '/media/other/Outside'], { mountPoint: '/media/archive', name: 'My archive' })
  expect(html).toContain('My archive/Reports')
  expect(html).not.toContain('Outside')
})

it.each([
  { root: '/media/archive', current: '/media/archive', child: '/media/archive/Reports' },
  { root: '/', current: '/media/archive/', child: '/media/archive/Reports' },
  { root: 'C:/', current: 'c:\\', child: 'C:/Reports' },
])('blocks selecting $current for chat but still allows its child', async ({ root, current, child }) => {
  mock.picker.rootPath.value = root
  mock.picker.currentDir.value = current
  const standard = await view()
  expect(standard.html.match(/<button[^>]*value="ok"[^>]*>/)?.[0]).not.toContain('disabled')
  standard.bindings.chooseCurrent()
  expect(standard.selected).toHaveBeenCalledExactlyOnceWith(current)
  mock.remember.mockClear()
  const chat = await view([], undefined, false)
  expect(chat.html.match(/<button[^>]*value="ok"[^>]*>/)?.[0]).toContain('disabled')
  chat.bindings.chooseCurrent()
  expect(chat.selected).not.toHaveBeenCalled()
  expect(mock.remember).not.toHaveBeenCalled()
  mock.picker.currentDir.value = child
  chat.bindings.chooseCurrent()
  expect(chat.selected).toHaveBeenCalledExactlyOnceWith(child)
})

it.each(['copy', 'move'] as const)('blocks the source and its descendants for %s only', async action => {
  const { html, bindings, selected } = await view([], undefined, true, { action, directories: ['/media/archive/Reports'] })
  expect(html).toContain(action + '_here')
  expect(html).toContain('create_folder')
  bindings.chooseCurrent()
  mock.picker.currentDir.value = '/media/archive/Reports/Invoices'
  bindings.chooseCurrent()
  expect(selected).not.toHaveBeenCalled()
  mock.picker.currentDir.value = '/media/archive/Reports-old'
  bindings.chooseCurrent()
  expect(selected).toHaveBeenCalledWith('/media/archive/Reports-old')
})

it('enters the newly created folder without submitting the transfer', async () => {
  const { bindings, selected } = await view([], undefined, true, { action: 'copy', directories: [] })
  bindings.createFolder()
  const options = mock.push.mock.calls[0][1]
  expect(options.validate('..')).toBe('invalid_file_path')
  expect(options.getVariables('Archive')).toEqual({ path: '/media/archive/Reports/Archive' })
  expect(mock.picker.enterDir).not.toHaveBeenCalled()
  options.done('Archive')
  expect(mock.picker.enterDir).toHaveBeenCalledExactlyOnceWith('/media/archive/Reports/Archive')
  expect(selected).not.toHaveBeenCalled()
})
