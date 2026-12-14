import DeviceSelect from '@/components/DeviceSelect.vue'
import { h, ref, toHandlerKey } from 'vue'
import { expect, it, vi } from 'vitest'
import { click, clientTemplate, content, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'
import FileThumb from '@/components/files/FileThumb.vue'
import FileTransferModal from '@/views/files/FileTransferModal.vue'
import DirectoryPickerPanel from '@/components/DirectoryPickerPanel.vue'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import { Modal } from '@/components/modal'

const io = vi.hoisted(() => ({
  query: vi.fn(), bind: vi.fn(), picker: vi.fn(), remember: vi.fn(), release: vi.fn(),
  push: () => {}, ready: () => {},
}))
vi.mock('@/lib/device/client-id', () => ({ getRemoteClientId: () => '' }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: io.query, bindGraphqlClient: io.bind }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {
  canReceive: () => false,
  subscribe: (_field: string, push: () => void, _end: unknown, ready: () => void) => {
    io.push = push
    io.ready = ready
    return io.release
  },
} }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { deviceName: 'Source' } }) }))
vi.mock('@/hooks/directory-picker', () => ({ useDirectoryPicker: io.picker }))
vi.mock('@/hooks/recent-selected-dirs', () => ({ useRecentSelectedDirs: () => ({ recentDirs: ref([]), remember: io.remember }) }))
vi.mock('@/components/DirectoryBrowser.vue', () => ({ default: { render: () => h('main') } }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/lib/api/mutation', () => ({ initMutation: vi.fn(), createDirGQL: 'create' }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))
vi.mock('@/components/base/VSelect.vue', () => ({
  default: { props: ['options', 'modelValue'], emits: ['update:modelValue'], setup(props: any, { emit }: any) {
      return () => h('select', { onClick: () => emit('update:modelValue', 'target') }, props.options.map((o: any) => o.label).join(','))
    } },
}))
clientTemplate(DeviceSelect, 'src/components/DeviceSelect.vue')
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')
clientTemplate(FileTransferModal, 'src/views/files/FileTransferModal.vue')
clientTemplate(DirectoryPickerPanel, 'src/components/DirectoryPickerPanel.vue')
clientTemplate(DirectoryPickerModal, 'src/components/DirectoryPickerModal.vue')

it.each(['move', 'copy'])('keeps the %s dialog open while switching devices and returns the destination', async action => {
  vi.clearAllMocks()
  io.query.mockResolvedValue({ data: { app: { clientId: 'source' }, peers: [
    { id: 'target', name: 'Archive', managed: true }, { id: 'chat', name: 'Chat', managed: false },
  ] } })
  const request = vi.fn()
  io.bind.mockReturnValue(request)
  io.picker.mockImplementation(() => ({
    rootPath: ref('/'), currentDir: ref('/same'), listing: ref(false), listingError: ref(''), loadingVolumes: ref(false),
  }))
  const selected = vi.fn()
  const button = { setup(_: unknown, { slots }: any) { return () => h('button', slots.default?.()) } }
  const page = renderView(FileTransferModal, {
    title: action, initialPath: '/source', action,
    files: [{ name: 'Reports', path: '/same', isDir: true, extension: '' }],
    [toHandlerKey(Modal.EVENT_PROMPT)]: selected,
  }, {
    VModal: ModalShell, VFilledButton: button, VTextButton: button,
  })
  try {
    io.ready()
    await flush()
    const selector = nodes(page.root).find(n => n.tag === 'select')!
    expect(content(page.root)).toContain('Reports')
    expect(content(page.root)).not.toContain('x_selected')
    expect(nodes(page.root).find(n => n.tag === 'img')?.props.src).toBe('/ficons/folder.svg')
    expect(content(selector)).toBe('Source,Archive')
    const confirm = () => nodes(page.root).find(n => n.props.value === 'ok')!
    expect(confirm().props.disabled).toBe(true)
    const dialog = nodes(page.root).find(n => n.tag === 'section')!
    click(selector)
    await flush()
    expect(nodes(page.root).includes(dialog)).toBe(true)
    expect(nodes(page.root).includes(selector)).toBe(true)
    expect(content(page.root)).toContain('Reports')
    expect(io.picker).toHaveBeenLastCalledWith('', undefined, 'target', request)
    expect(confirm().props.disabled).toBe(false)
    click(confirm())
    await flush()
    expect(selected).toHaveBeenCalledExactlyOnceWith({ dstDir: '/same', dstPeerId: 'target' })
    expect(io.remember).toHaveBeenCalledWith('/same')
  } finally { page.unmount() }
  expect(io.release).toHaveBeenCalledOnce()
})

it.each([1, 3, 8])('previews at most three of %i selected files without a device switch for a single device', async count => {
  io.query.mockResolvedValue({ data: { app: { clientId: 'source' }, peers: [] } })
  io.picker.mockImplementation(() => ({
    rootPath: ref('/'), currentDir: ref('/'), listing: ref(false), listingError: ref(''), loadingVolumes: ref(false),
  }))
  const files = Array.from({ length: count }, (_, index) => ({
    name: `Report ${index}.pdf`, path: `/Report ${index}.pdf`, extension: 'pdf', size: 3200000, isDir: false,
  }))
  const button = { render: () => h('button') }
  const tooltip = { mounted: vi.fn() }
  const page = renderView({ ...FileTransferModal, directives: { tooltip } }, { title: 'Move', action: 'move', initialPath: '/', files }, {
    VModal: ModalShell, VFilledButton: button, VTextButton: button,
  })
  try {
    io.ready()
    await flush()
    const all = nodes(page.root)
    expect(all.some(n => n.tag === 'select')).toBe(false)
    const images = all.filter(n => n.tag === 'img')
    const names = files.slice(0, 3).map(file => file.name)
    expect(images.map(image => image.props.alt)).toEqual(names)
    expect(tooltip.mounted.mock.calls.map(([, binding]) => binding.value)).toEqual(names)
    expect(images.every(image => image.props.title === undefined)).toBe(true)
    const text = content(page.root)
    if (count === 1) {
      expect(text).toContain('Report 0.pdf')
      expect(text).toContain('PDF · 3.2 MB')
    } else {
      expect(text).toContain('x_selected')
      expect(text.includes('+5')).toBe(count === 8)
    }
  } finally { page.unmount() }
})
