import { h, ref, toHandlerKey } from 'vue'
import { expect, it, vi } from 'vitest'
import { click, clientTemplate, content, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'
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
    title: action, description: '1', initialPath: '/source', action, directories: ['/same'],
    [toHandlerKey(Modal.EVENT_PROMPT)]: selected,
  }, {
    VModal: ModalShell, VFilledButton: button, VTextButton: button,
    VSelect: { props: ['options', 'modelValue'], emits: ['update:modelValue'], setup(props: any, { emit }: any) {
      return () => h('select', { onClick: () => emit('update:modelValue', 'target') }, props.options.map((o: any) => o.label).join(','))
    } },
  })
  try {
    io.ready()
    await flush()
    const selector = nodes(page.root).find(n => n.tag === 'select')!
    expect(content(selector)).toBe('Source,Archive')
    const confirm = () => nodes(page.root).find(n => n.props.value === 'ok')!
    expect(confirm().props.disabled).toBe(true)
    const dialog = nodes(page.root).find(n => n.tag === 'section')!
    click(selector)
    await flush()
    expect(nodes(page.root).includes(dialog)).toBe(true)
    expect(nodes(page.root).includes(selector)).toBe(true)
    expect(io.picker).toHaveBeenLastCalledWith('', undefined, 'target', request)
    expect(confirm().props.disabled).toBe(false)
    click(confirm())
    await flush()
    expect(selected).toHaveBeenCalledExactlyOnceWith({ dstDir: '/same', dstPeerId: 'target' })
    expect(io.remember).toHaveBeenCalledWith('/same')
  } finally { page.unmount() }
  expect(io.release).toHaveBeenCalledOnce()
})
