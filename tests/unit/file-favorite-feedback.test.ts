import { expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { useFilesSidebar } from '@/hooks/files-sidebar'
import { useFilesActions } from '@/views/files/hooks/useFilesActions'
import { addFavoriteFolderGQL, removeFavoriteFolderGQL } from '@/lib/api/mutation'
import type { IFile } from '@/lib/file'
import { click, content, flush, nodes, renderView, clientTemplate } from '../helpers/vue-node-renderer'
import FileActionButtons from '@/views/files/FileActionButtons.vue'
import { h } from 'vue'

const { gqlFetch, notify, emit } = vi.hoisted(() => ({
  gqlFetch: vi.fn(), notify: vi.fn(), emit: vi.fn(),
}))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch }))
vi.mock('@/components/toaster', () => ({ default: notify }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit } }))
vi.mock('@/plugins/router', () => ({
  default: { currentRoute: ref({ path: '/files', fullPath: '/files', query: {} }) },
  replacePath: vi.fn(),
}))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/hooks/files', () => ({
  useVolumes: () => ({ storageVolumes: ref([]) }),
  useFavoriteFolders: () => ({ favoriteFolders: ref([{ rootPath: '/fixtures', fullPath: '/fixtures/Photos' }]) }),
  useSearch: () => ({ parseQ: vi.fn() }),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn(), promptModal: vi.fn() }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/components/ShareOptionsModal.vue', () => ({ default: {} }))
vi.mock('@/components/TransferDropdown.vue', () => ({ default: () => null }))
vi.mock('@/lib/api/file', () => ({ getFileUrlByPath: vi.fn() }))

clientTemplate(FileActionButtons, 'src/views/files/FileActionButtons.vue')

const folder = { id: 'photos', name: 'Photos', path: '/fixtures/Photos', isDir: true } as IFile
const noop = () => {}

it.each([
  ['add', false], ['add', true], ['remove', false], ['remove', true],
] as const)('%s favorite: only shows a toast if the request fails (%s)', async (action, failed) => {
  vi.clearAllMocks()
  vi.stubGlobal('__IS_TAURI__', true)
  const error = 'Favorite could not be saved'
  gqlFetch.mockResolvedValue(failed ? { errors: [{ message: error }] } : { data: {} })
  const view = renderView({
    setup() {
      if (action === 'remove') {
        const sidebar = useFilesSidebar()
        return () => h('button', { onClick: () => sidebar.removeFavoriteFolder(sidebar.favoriteLinks.value[0]) })
      }
      const actions = useFilesActions({
        items: ref([folder]), total: ref(1), selectedIds: ref([]), clearSelection: noop,
        filter: { parent: '/fixtures' } as Parameters<typeof useFilesActions>[0]['filter'],
        rootDir: computed(() => '/fixtures'), t: key => key, fetch: noop,
        downloadEach: async () => {}, downloadFiles: noop, createPath: ref(''), createVariables: noop,
        createMutation: noop, renameItem: ref(), renameMutation: noop, renameVariables: noop,
        renameDone: () => true,
      })
      return () => h(FileActionButtons, { item: folder, onAddToFavorites: actions.addToFavoritesClick })
    },
  }, {}, {
    VIconButton: () => null, VCopyButton: () => null, DownloadButton: () => null,
    VDropdown: { setup: (_, { slots }) => () => h('menu', slots.default?.()) },
  })
  try {
    click(nodes(view.root).find(node => action === 'add' ? content(node) === 'add_to_favorites' && node.props.class === 'dropdown-item' : node.tag === 'button')!)
    await flush()
    expect(gqlFetch).toHaveBeenCalledExactlyOnceWith(
      action === 'add' ? addFavoriteFolderGQL : removeFavoriteFolderGQL,
      action === 'add' ? { rootPath: '/fixtures', fullPath: folder.path } : { fullPath: folder.path },
      { dedupe: false },
    )
    expect(notify).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledExactlyOnceWith(...(failed ? ['toast', error] : ['refetch_favorite_folders']))
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
