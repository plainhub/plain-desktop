import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import FileRowThumb from '@/views/files/FileRowThumb.vue'
import { computed, h, ref } from 'vue'
import FileActionButtons from '@/views/files/FileActionButtons.vue'
import FileListItem from '@/views/files/FileListItem.vue'
import { useFilesActions } from '@/views/files/hooks/useFilesActions'
import type { IFile } from '@/lib/file'
import { click, content, clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const mocks = vi.hoisted(() => ({
  menu: vi.fn(), prompt: vi.fn(), create: vi.fn(), copy: vi.fn(), toast: vi.fn(), context: 'device-one',
}))
vi.mock('@/components/TransferDropdown.vue', () => ({ default: () => null }))
vi.mock('@/components/contextmenu', () => ({ contextmenu: mocks.menu }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn(), promptModal: mocks.prompt, Modal: { EVENT_PROMPT: 'prompt' } }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => mocks.context }))
vi.mock('@/lib/api/mutation', () => ({
  setTempValueGQL: 'temp', addFavoriteFolderGQL: 'favorite', createShareGQL: 'share', trashFilesGQL: 'trash',
  initMutation: ({ document }: { document: string }) => ({ mutate: document === 'share' ? mocks.create : vi.fn(), onDone: vi.fn() }),
}))
vi.mock('@/lib/api/file', () => ({ getFileUrlByPath: () => 'https://device.test/fs?id=private' }))
vi.mock('@/lib/file', async (original) => ({ ...await original<typeof import('@/lib/file')>(), fileThumbUrl: () => '' }))
vi.mock('@/lib/clipboard', () => ({ copyTextToClipboard: mocks.copy }))
vi.mock('@/components/toaster', () => ({ default: mocks.toast }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null) }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

clientTemplate(FileRowThumb, 'src/views/files/FileRowThumb.vue')
clientTemplate(FileActionButtons, 'src/views/files/FileActionButtons.vue')
clientTemplate(FileListItem, 'src/views/files/FileListItem.vue')

const file = { id: 'report', name: 'report.txt', path: '/fixtures/report.txt', isDir: false } as IFile
const publicLink = 'https://device.test/s/share-id#share-key'
const noop = () => {}
const filter = { parent: '/fixtures' } as Parameters<typeof useFilesActions>[0]['filter']

function mountRow(overrides: Record<string, unknown> = {}) {
  const view = renderView({
    setup() {
      const actions = useFilesActions({
        items: ref([file]), total: ref(1), selectedIds: ref([]), clearSelection: noop,
        filter, rootDir: computed(() => '/fixtures'), urlTokenKey: ref(null), t: key => key,
        fetch: noop, downloadEach: async () => {},
        downloadFiles: noop, createPath: ref(''), createVariables: noop, createMutation: noop,
        renameItem: ref(), renameMutation: noop, renameVariables: noop, renameDone: () => true,
      })
      return () => h(FileListItem, {
        item: file, index: 0, selectedIds: [], shiftEffectingIds: [], shouldSelect: false,
        isPhone: false,
        handleItemClick: noop, handleMouseOver: noop, toggleSelect: noop,
        viewItem: noop, clickItem: noop,
        onShareLink: actions.shareLinkItem, onCopyLink: actions.copyLinkItem, ...overrides,
      })
    },
  }, {}, {
    FileItemLayout: { setup: (_, { slots }) => () => h('article', [slots.image?.(), slots.actions?.()]) },
    FileActionButtons, FileThumb: () => h('img'), VCircularProgress: () => h('progress'),
    VIconButton: { render: () => h('button') }, DownloadButton: () => null, VDropdown: { setup: (_, { slots }) => () => slots.trigger ? h('menu', slots.default?.()) : null },
  })
  const row = nodes(view.root).find(node => node.tag === 'article')!
  return { view, row }
}

function rightClick(row: ReturnType<typeof mountRow>['row']) {
  const preventDefault = vi.fn()
  fire(row, 'onContextmenu', { clientX: 10, clientY: 15, defaultPrevented: false, preventDefault })
  return preventDefault
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('__IS_TAURI__', true)
  mocks.context = 'device-one'
  mocks.copy.mockResolvedValue(true)
  mocks.create.mockResolvedValue({ data: { createShare: { url: publicLink } } })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('creates and copies a read-only link for the right-clicked file only after confirmation', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T01:00:00Z'))
  mocks.prompt.mockResolvedValue({ type: 'confirm', name: 'Report', expiryHours: 1 })
  const { row, view } = mountRow()
  try {
    expect(rightClick(row)).toHaveBeenCalledOnce()
    expect(mocks.menu.mock.calls[0][0].items[0].label).toBe('share_link')
    expect(mocks.create).not.toHaveBeenCalled()
    mocks.menu.mock.calls[0][0].items[0].onClick()
    await flush()
    expect(mocks.prompt.mock.calls[0][1]).toEqual({ path: file.path, file: true })
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
      input: {
        name: 'Report', password: '', expiresAt: '2026-12-10T02:00:00.000Z', readOnly: true,
        data: [{ virtualPath: '/report.txt', realPath: file.path, isDir: false }],
      },
    })
    expect(mocks.copy).toHaveBeenCalledExactlyOnceWith(publicLink)
  } finally { view.unmount() }
})

it.each(['cancel', 'device changed', 'request failed'])('does not copy anything when %s', async (scenario) => {
  mocks.prompt.mockImplementationOnce(async () => {
    if (scenario === 'cancel') return undefined
    if (scenario === 'device changed') mocks.context = 'device-two'
    return { type: 'confirm', name: file.name, expiryHours: 0 }
  })
  if (scenario === 'request failed') mocks.create.mockResolvedValueOnce(undefined)
  const { row, view } = mountRow()
  try {
    rightClick(row)
    mocks.menu.mock.calls[0][0].items[0].onClick()
    await flush()
    expect(mocks.create).toHaveBeenCalledTimes(scenario === 'request failed' ? 1 : 0)
    expect(mocks.copy).not.toHaveBeenCalled()
  } finally { view.unmount() }
})

it.each([
  { item: { ...file, isDir: true } }, { inZip: true }, { selectedIds: ['report', 'other'] },
])('does not replace the context menu outside the single-file scope (%j)', overrides => {
  const { row, view } = mountRow(overrides)
  try {
    expect(rightClick(row)).not.toHaveBeenCalled()
    expect(mocks.menu).not.toHaveBeenCalled()
  } finally { view.unmount() }
})

it('keeps the thumbnail and shows progress on the trash button only for row actions', () => {
  for (const deleting of ['row', 'bulk']) {
    const { row, view } = mountRow({ deleting, item: { ...file, isDir: true } })
    try {
      expect(nodes(row).some(n => n.tag === 'img')).toBe(true)
      const trash = nodes(row).find(n => n.tag === 'button')!
      expect(trash.props.loading).toBe(deleting === 'row')
      expect(trash.props.disabled).toBe(true)
    } finally { view.unmount() }
  }
})

it.each(['copy', 'move'] as const)('forwards the folder row from the %s menu action', action => {
  const folder = { ...file, isDir: true }
  const handler = vi.fn()
  const { view } = mountRow({ item: folder, [action === 'copy' ? 'onCopyItem' : 'onMoveItem']: handler })
  try {
    const entries = nodes(view.root).filter(node => node.props.class === 'dropdown-item')
    expect(entries.map(content)).not.toContain('paste')
    click(entries.find(node => content(node) === action + '_to')!)
    expect(handler).toHaveBeenCalledExactlyOnceWith(folder)
  } finally { view.unmount() }
})
