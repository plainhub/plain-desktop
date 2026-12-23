import { expect, it, vi } from 'vitest'
import { computed, h, ref } from 'vue'
import { DataType } from '@/lib/data'
import type { ISource } from '@/components/lightbox/types'
import LightboxKeyboardShortcuts from '@/components/lightbox/LightboxKeyboardShortcuts.vue'
import LightboxInfo from '@/components/lightbox/LightboxInfo.vue'
import LightboxFileActionButtons from '@/components/lightbox/LightboxFileActionButtons.vue'
import DeleteConfirmPopup from '@/components/base/DeleteConfirmPopup.vue'
import VDropdownMenu from '@/components/base/VDropdownMenu.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/components/lightbox/LightboxMoveToFolders.vue', () => ({ default: { render: () => null } }))
vi.mock('@/hooks/media-trash', () => ({
  useMediaTrash: () => ({ trash: vi.fn(), trashLoading: () => false }),
  useMediaRestore: () => ({ restore: vi.fn(), restoreLoading: () => false }),
  useFileTrashState: (current: () => { type?: string; trashed?: boolean }) => ({ isTrashed: computed(() => !!current()?.trashed), canDelete: ref(true), canMove: ref(true), canTrash: computed(() => current()?.type === 'IMAGE') }),
}))

clientTemplate(LightboxKeyboardShortcuts, 'src/components/lightbox/LightboxKeyboardShortcuts.vue')
clientTemplate(LightboxInfo, 'src/components/lightbox/LightboxInfo.vue')
clientTemplate(LightboxFileActionButtons, 'src/components/lightbox/LightboxFileActionButtons.vue')
clientTemplate(DeleteConfirmPopup, 'src/components/base/DeleteConfirmPopup.vue')
clientTemplate(VDropdownMenu, 'src/components/base/VDropdownMenu.vue')
clientTemplate(VFilledButton, 'src/components/base/VFilledButton.vue')
clientTemplate(VOutlinedButton, 'src/components/base/VOutlinedButton.vue')

it('opens an anchored delete popup by button or keyboard and keeps the file actions visible', async () => {
  const listener = vi.fn()
  const deleteFile = vi.fn(async () => true)
  const onDeleteFile = vi.fn()
  const empty = { render: () => null }
  vi.stubGlobal('document', { addEventListener: listener, removeEventListener: vi.fn(), getElementById: vi.fn(), querySelector: vi.fn() })
  const view = renderView(LightboxInfo, {
    current: { path: '/fixture/file.pdf', name: 'file.pdf' }, deleteFile, onDeleteFile, urlTokenKey: '', tagsMap: new Map(), imageQuality: 'fast',
  }, {
    VDropdownMenu, DeleteConfirmPopup, LightboxFileActionButtons, VFilledButton, VOutlinedButton, VCircularProgress: empty,
    LightboxQualityDropdown: empty, LightboxKeyboardShortcuts: empty, LightboxFileDetails: empty, LightboxFileTags: empty,
  })
  try {
    const keydown = listener.mock.calls.find(([event]) => event === 'keydown')?.[1]
    expect(keydown).toBeTypeOf('function')
    const button = (label: string) => nodes(view.root).find(node => node.tag === 'button' && content(node).trim() === label)
    const popup = () => nodes(view.portal).find(node => node.props.class?.includes('is-open'))
    click(button('delete')!)
    await flush()
    expect(button('rename')).toBeDefined()
    expect(button('delete')!.props.id).toBeTruthy()
    expect(content(popup()!)).toContain('confirm_to_delete_name')
    click(nodes(popup()!).find(node => node.tag === 'button' && content(node) === 'cancel')!)
    await flush()
    expect(popup()).toBeUndefined()
    keydown({ key: 'Delete', preventDefault() {} })
    await flush()
    expect(onDeleteFile).not.toHaveBeenCalled()
    expect(deleteFile).not.toHaveBeenCalled()
    expect(content(popup()!)).toContain('confirm_to_delete_name')
    click(nodes(popup()!).find(node => node.tag === 'button' && content(node) === 'confirm')!)
    await flush()
    expect(deleteFile).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('describes each delete shortcut according to the current file trash state', async () => {
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  const empty = { render: () => null }
  const current = ref<ISource>({ path: '/fixture/image.png', name: 'image.png', src: '', size: 1, durationMs: 0, type: DataType.IMAGE, trashed: false })
  const view = renderView({ setup: () => () => h(LightboxInfo, {
    current: current.value, deleteFile: async () => true, urlTokenKey: '', tagsMap: new Map(), imageQuality: 'fast',
  }) }, {}, {
    LightboxKeyboardShortcuts,
    KeyboardShortcuts: { props: ['shortcuts'], setup: (props: any) => () => h('div', { class: 'shortcut-labels' }, props.shortcuts.map((shortcut: any) => h('span', shortcut.description))) },
    LightboxQualityDropdown: empty, LightboxFileDetails: empty, LightboxFileTags: empty,
    VDropdownMenu, DeleteConfirmPopup, LightboxFileActionButtons, VFilledButton, VOutlinedButton, VCircularProgress: empty,
  })
  const deletionLabels = () => nodes(nodes(view.root).find(node => node.props.class?.includes('shortcut-labels'))!).filter(node => node.tag === 'span').slice(2, 4).map(content)
  try {
    expect(deletionLabels()).toEqual(['move_to_trash', 'move_to_trash'])
    current.value = { ...current.value, trashed: true }
    await flush()
    expect(deletionLabels()).toEqual(['delete_file', 'delete_file'])
    current.value = { ...current.value, type: undefined, trashed: false }
    await flush()
    expect(deletionLabels()).toEqual(['delete_file', 'delete_file'])
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
