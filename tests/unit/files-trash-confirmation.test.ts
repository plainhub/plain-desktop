import CollectionItemLayout from '@/components/CollectionItemLayout.vue'
import emitter from '@/plugins/eventbus'
import VTextButton from '@/components/base/VTextButton.vue'
import RequestAccessButton from '@/components/RequestAccessButton.vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import FileRowThumb from '@/views/files/FileRowThumb.vue'
import { h, KeepAlive, provide, ref } from 'vue'
import FilesTrashView from '@/views/files/FilesTrashView.vue'
import FilePreviewListItem from '@/views/files/FilePreviewListItem.vue'
import AudioTimeline from '@/components/AudioTimeline.vue'
import FileAudioControls from '@/components/FileAudioControls.vue'
import FileTrashActions from '@/views/files/FileTrashActions.vue'
import FileItemDetails from '@/views/files/FileItemDetails.vue'
import ListItemPhone from '@/components/base/ListItemPhone.vue'
import FileItemLayout from '@/views/files/FileItemLayout.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { provideFileAudio } from '@/hooks/file-audio'
import { showActionError } from '@/hooks/show-action-error'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({
  rows: [] as { path: string; name: string; size: number; updatedAt: string; isDir: boolean }[],
  preview: vi.fn(),
  audio: vi.fn((path: string) => path),
  restore: vi.fn(),
  purge: vi.fn(),
  requestAccess: vi.fn(),
  error: '',
  list: vi.fn(),
  listGate: null as Promise<void> | null,
  mediaUpdated: (_change: { types: string[] }) => {},
  tasks: (_rows: unknown[]) => {},
  attached: () => {},
  accessUpdated: () => {},
}))

const context = ref('test')
const app = ref({ access: ['FILES'] })

vi.mock('@/lib/api/query', () => ({ trashedFilesGQL: 'list' }))
vi.mock('@/lib/api/mutation', () => ({
  deleteFilesGQL: 'purge', restoreFilesGQL: 'restore', requestAccessGQL: 'requestAccess',
  initMutation: () => ({ loading: ref(false), mutate: state.requestAccess }),
}))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => context.value, gqlFetch: async (operation: string, parameters: unknown, ...options: unknown[]) => {
  if (operation === 'restore') return state.restore(parameters)
  if (operation === 'purge') return state.purge(parameters)
  if (operation === 'list') state.list(parameters, ...options)
  const result = state.error ? { errors: [{ message: state.error, extensions: { code: state.error } }] } : { data: { trashedFiles: state.rows } }
  if (state.listGate) await state.listGate
  return result
} }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {
  subscribe: (event: string, refresh: (change?: unknown) => void, _end?: () => void, ready?: () => void) => {
    if (event === 'fileTasksChanged') {
      state.attached = ready!
      state.tasks = refresh as typeof state.tasks
      state.tasks([])
    }
    if (event === 'accessUpdated') state.accessUpdated = refresh
    if (event === 'mediaUpdated') state.mediaUpdated = refresh
    return () => {}
  },
} }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/plugins/tapphone', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/peer-client', () => ({ gqlFetchPeer: vi.fn() }))
vi.mock('@/lib/device/login-peers', () => ({ findLoginPeer: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null), app }) }))
vi.mock('pinia', () => ({ storeToRefs: (value: unknown) => value }))
vi.mock('@/components/OnlinePreviewIcon.vue', () => ({ default: { render: () => null } }))
vi.mock('@/lib/api/text-file', () => ({ getTextFileId: (_key: unknown, path: string) => path }))
vi.mock('@/lib/browser', () => ({ openUrl: state.preview }))
vi.mock('@/hooks/files', () => ({ useDownload: () => ({ downloadFile: vi.fn() }), useFileLightbox: () => vi.fn() }))
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open: vi.fn() }) }))

clientTemplate(CollectionItemLayout, 'src/components/CollectionItemLayout.vue')
clientTemplate(FileRowThumb, 'src/views/files/FileRowThumb.vue')
clientTemplate(FilesTrashView, 'src/views/files/FilesTrashView.vue')
clientTemplate(FilePreviewListItem, 'src/views/files/FilePreviewListItem.vue')
clientTemplate(FileTrashActions, 'src/views/files/FileTrashActions.vue')
clientTemplate(FileItemDetails, 'src/views/files/FileItemDetails.vue')
clientTemplate(ListItemPhone, 'src/components/base/ListItemPhone.vue')
clientTemplate(AudioTimeline, 'src/components/AudioTimeline.vue')
clientTemplate(FileAudioControls, 'src/components/FileAudioControls.vue')
clientTemplate(FileItemLayout, 'src/views/files/FileItemLayout.vue')
clientTemplate(VTextButton, 'src/components/base/VTextButton.vue')
clientTemplate(RequestAccessButton, 'src/components/RequestAccessButton.vue')
clientTemplate(NoDataPlaceholder, 'src/components/NoDataPlaceholder.vue')

beforeEach(() => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('localStorage', { getItem: () => null })
  vi.stubGlobal('window', { getSelection: () => null, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  state.rows = ['a', 'b'].map(key => ({ path: `/disk/.plain-trash/files/f-123-${key}.txt`, name: `${key}.txt`, size: 12, updatedAt: '2026-11-22T00:00:00Z', isDir: false }))
  state.restore.mockReset().mockResolvedValue({ data: { restoreFiles: { status: "DONE", completedPaths: [] } } })
  state.purge.mockReset().mockResolvedValue({ data: { deleteFiles: { status: "DONE", completedPaths: [] } } })
  state.preview.mockClear()
  state.requestAccess.mockReset().mockResolvedValue({ data: { requestAccess: true } })
  state.error = ''
  state.list.mockClear()
  state.listGate = null
  context.value = 'test'
  app.value = { access: ['FILES'] }
  state.mediaUpdated = () => {}
  state.accessUpdated = () => {}
  vi.mocked(showActionError).mockClear()
})

afterEach(() => vi.unstubAllGlobals())

const OtherPage = { render: () => h('div', 'other page') }

function mountTrash(isPhone = false, active = ref(true)) {
  return renderView({ setup() {
    const player = provideFileAudio(state.audio)
    provide('compactLayout', ref(isPhone))
    return () => h('main', [h('audio', { ref: player.element }), h(KeepAlive, null, () => active.value ? h(FilesTrashView) : h(OtherPage))])
  } }, {}, {
    DownloadButton: () => null,
    NoDataPlaceholder,
    FileSkeletonItem: { render: () => h('div', { class: 'file-skeleton' }) },
    VCircularProgress: () => null,
    VTextButton: { setup: (_, { slots }) => () => h('button', slots.default?.()) },
    FileThumb: { render: () => h('span') },
    OnlinePreviewIcon: () => null,
    ListItemPhone,
    FileAudioControls,
    VDropdown: { setup: (_, { slots }) => () => h('aside', [slots.trigger?.(), slots.default?.()]) },
    FieldId: { render: () => h('span') },
    VCheckbox: { render: () => h('input') },
    VIconButton: { render: () => h('button') },
    DeleteConfirmPopup: { render: () => h('div', { 'data-popup': true }) },
  }, element => {
    if (element.tag === 'audio') Object.assign(element, { play: vi.fn(), pause: vi.fn(), removeEventListener: vi.fn() })
  })
}

it('uses the file skeleton only on first load and keeps rows during reactivation', async () => {
  const initial = Promise.withResolvers<void>()
  state.listGate = initial.promise
  const active = ref(true)
  const view = mountTrash(false, active)
  const skeletons = () => nodes(view.root).filter(node => node.props.class === 'file-skeleton')
  try {
    await flush()
    expect(skeletons()).toHaveLength(20)
    expect(content(view.root)).not.toContain('loading')
    initial.resolve()
    await flush()
    expect(content(view.root)).toContain('a.txt')
    expect(skeletons()).toHaveLength(0)
    active.value = false
    await flush()
    state.rows = [state.rows[1]!]
    const refresh = Promise.withResolvers<void>()
    state.listGate = refresh.promise
    active.value = true
    await flush()
    expect(state.list).toHaveBeenCalledTimes(2)
    expect(content(view.root)).toContain('a.txt')
    expect(content(view.root)).not.toContain('loading')
    expect(skeletons()).toHaveLength(0)
    refresh.resolve()
    await flush()
    expect(content(view.root)).not.toContain('a.txt')
    expect(content(view.root)).toContain('b.txt')
  } finally { view.unmount() }
})

it('preserves the empty state while reloading the same trash', async () => {
  state.rows = []
  const active = ref(true)
  const view = mountTrash(false, active)
  try {
    await flush()
    expect(content(view.root)).toContain('no_data')
    active.value = false
    await flush()
    const refresh = Promise.withResolvers<void>()
    state.listGate = refresh.promise
    active.value = true
    await flush()
    expect(content(view.root)).toContain('no_data')
    expect(content(view.root)).not.toContain('loading')
    refresh.resolve()
    await flush()
  } finally { view.unmount() }
})

it('drops the previous device rows and ignores an in-flight result when the device changes', async () => {
  const active = ref(true)
  const view = mountTrash(false, active)
  try {
    await flush()
    const old = Promise.withResolvers<void>()
    state.listGate = old.promise
    state.accessUpdated()
    await flush()
    active.value = false
    await flush()
    context.value = 'another-device'
    state.rows = [{ ...state.rows[0]!, path: '/other/other.txt', name: 'other.txt' }]
    const refresh = Promise.withResolvers<void>()
    state.listGate = refresh.promise
    active.value = true
    await flush()
    expect(content(view.root)).not.toContain('a.txt')
    expect(content(view.root)).not.toContain('b.txt')
    expect(nodes(view.root).filter(node => node.props.class === 'file-skeleton')).toHaveLength(20)
    old.resolve()
    await flush()
    expect(content(view.root)).not.toContain('a.txt')
    refresh.resolve()
    await flush()
    expect(content(view.root)).toContain('other.txt')
  } finally { view.unmount() }
})

it('clears cached rows before returning to a device whose file access was revoked', async () => {
  const active = ref(true)
  const view = mountTrash(false, active)
  try {
    await flush()
    expect(content(view.root)).toContain('a.txt')
    active.value = false
    await flush()
    app.value = { access: [] }
    state.error = 'NO_PERMISSION'
    const refresh = Promise.withResolvers<void>()
    state.listGate = refresh.promise
    active.value = true
    await flush()
    expect(content(view.root)).not.toContain('a.txt')
    refresh.resolve()
    await flush()
    expect(content(view.root)).toContain('NO_PERMISSION')
  } finally { view.unmount() }
})

it('ignores media index updates but refreshes after trash content changes', async () => {
  const view = mountTrash()
  try {
    await flush()
    expect(state.list).toHaveBeenCalledExactlyOnceWith({ offset: 0, limit: 200 })

    state.mediaUpdated({ types: ['VIDEO', 'IMAGE'] })
    state.tasks([{ id: 'copy', type: 'COPY', status: 'DONE' }])
    state.tasks([{ id: 'other', type: 'RESTORE', status: 'RUNNING' }])
    state.tasks([{ id: 'failed', type: 'TRASH', status: 'ERROR', completedPaths: [] }])
    await flush()
    expect(state.list).toHaveBeenCalledTimes(1)

    state.rows = [state.rows[1]!]
    state.tasks([{ id: 'other', type: 'RESTORE', status: 'DONE', completedPaths: ['/trash/a'] }])
    await flush()
    state.tasks([{ id: 'other', type: 'RESTORE', status: 'DONE', completedPaths: ['/trash/a'] }])
    await flush()
    expect(state.list).toHaveBeenCalledTimes(2)
    const partial = [{ id: 'partial', type: 'DELETE', status: 'ERROR', completedPaths: ['/trash/b'] }]
    state.tasks(partial)
    state.tasks(partial)
    await flush()
    expect(state.list).toHaveBeenCalledTimes(3)
    state.attached()
    state.tasks(partial)
    await flush()
    expect(state.list).toHaveBeenCalledTimes(4)
    expect(content(view.root)).not.toContain('a.txt')
    expect(content(view.root)).toContain('b.txt')
  } finally { view.unmount() }
})

it('shows the Files access action when Trash is denied and refreshes when access changes', async () => {
  state.error = 'NO_PERMISSION'
  const view = mountTrash()
  try {
    await flush()
    const settingsButton = () => nodes(view.root).find(node => node.tag === 'button' && content(node) === 'open_access_settings')
    expect(content(view.root)).toContain('NO_PERMISSION')
    expect(settingsButton()).toBeDefined()
    expect(showActionError).not.toHaveBeenCalled()
    click(settingsButton()!)
    expect(state.requestAccess).toHaveBeenCalledExactlyOnceWith({ feature: 'FILES' })

    state.error = ''
    state.accessUpdated()
    await flush()
    expect(content(view.root)).toContain('a.txt')
    expect(settingsButton()).toBeUndefined()

    state.error = 'NO_PERMISSION'
    state.accessUpdated()
    await flush()
    expect(content(view.root)).not.toContain('a.txt')
    expect(settingsButton()).toBeDefined()

    state.error = ''
    state.rows = []
    state.accessUpdated()
    await flush()
    expect(content(view.root)).toContain('no_data')
    expect(settingsButton()).toBeUndefined()
  } finally { view.unmount() }
})

it('allows disjoint restore and delete requests without unlocking each other or resending busy items', async () => {
  const restoring = Promise.withResolvers<unknown>()
  const deleting = Promise.withResolvers<unknown>()
  state.restore.mockReturnValueOnce(restoring.promise)
  state.purge.mockReturnValueOnce(deleting.promise)
  const view = mountTrash()
  const byLabel = (label: string) => nodes(view.root).filter(node => node.props['aria-label'] === label)
  const disabled = (label: string) => byLabel(label).map(node => Boolean(node.props.disabled))
  try {
    await flush()
    click(byLabel('restore')[0]!)
    await flush()
    expect(disabled('restore')).toEqual([true, false])
    expect(disabled('delete')).toEqual([true, false])
    click(byLabel('restore')[0]!)
    expect(state.restore).toHaveBeenCalledExactlyOnceWith({ paths: [state.rows[0]!.path] })

    click(byLabel('delete')[1]!)
    await flush()
    fire(nodes(view.root).find(node => node.props['data-popup'])!, 'onConfirm', {})
    await flush()
    expect(state.purge).toHaveBeenCalledExactlyOnceWith({ paths: [state.rows[1]!.path] })
    expect(disabled('restore')).toEqual([true, true])
    expect(byLabel('restore').map(node => node.props.loading)).toEqual([true, false])
    expect(byLabel('delete').map(node => node.props.loading)).toEqual([false, true])

    deleting.reject(new Error('delete failed'))
    await flush()
    expect(disabled('delete')).toEqual([true, false])
    expect(byLabel('delete')[1]!.props.loading).toBe(false)
    expect(showActionError).toHaveBeenCalledOnce()
    restoring.resolve({ data: { restoreFiles: { status: "DONE", completedPaths: [] } } })
    await flush()
    expect(disabled('restore')).toEqual([false, false])
  } finally { view.unmount() }
})

it('confirms and submits only the available paths in a mixed bulk selection', async () => {
  const restoring = Promise.withResolvers<unknown>()
  state.restore.mockReturnValueOnce(restoring.promise)
  const purge = Promise.withResolvers<unknown>()
  state.purge.mockReturnValueOnce(purge.promise)
  const view = mountTrash()
  const element = (key: string, value: unknown) => nodes(view.root).find(node => node.props[key] === value)!
  try {
    await flush()
    click(element('aria-label', 'restore'))
    await flush()
    fire(nodes(view.root).find(node => node.tag === 'input')!, 'onChange', { target: { checked: true } })
    await flush()
    const bulk = element('id', 'files-trash-bulk')
    expect(bulk.props.disabled).toBe(false)
    click(bulk)
    await flush()
    expect(element('data-popup', true).props.count).toBe(1)
    fire(element('data-popup', true), 'onConfirm', {})
    expect(state.purge).toHaveBeenCalledExactlyOnceWith({ paths: [state.rows[1]!.path] })
    await flush()
    expect(nodes(view.root).filter(n => n.props.loading).map(n => n.props['aria-label'])).toEqual(['delete', 'restore'])
    purge.resolve({})
    restoring.resolve({ data: { restoreFiles: { status: "DONE", completedPaths: [] } } })
    await flush()
  } finally { view.unmount() }
})

it('keeps bulk actions in the left toolbar group and shows progress only there', async () => {
  const restoring = Promise.withResolvers<unknown>()
  state.restore.mockReturnValueOnce(restoring.promise)
  const view = mountTrash()
  try {
    await flush()
    fire(nodes(view.root).find(n => n.tag === 'input')!, 'onChange', { target: { checked: true } })
    await flush()
    const buttons = () => nodes(view.root).filter(n => n.props['aria-label'] === 'restore')
    const toolbar = nodes(view.root).find(n => n.props.class === 'top-app-bar')!
    const title = toolbar.children.find(n => n.props.class === 'title')!
    const actions = nodes(title).filter(n => n.tag === 'button')
    expect(actions.map(n => n.props['aria-label'])).toEqual(['restore', 'delete'])
    expect(content(title.children[0]!)).toBe('x_selected')
    click(actions[0]!)
    await flush()
    expect(buttons().map(n => n.props.loading)).toEqual([true, false, false])
    restoring.resolve({})
    await flush()
    expect(buttons().every(n => !n.props.loading)).toBe(true)
  } finally { view.unmount() }
})

it('requires a new permanent-delete confirmation if selected Trash paths disappear', async () => {
  const view = mountTrash()
  const element = (key: string, value: unknown) => nodes(view.root).find((node) => node.props[key] === value)!
  const openBulk = async () => {
    click(element('id', 'files-trash-bulk'))
    await flush()
  }
  try {
    await flush()
    fire(nodes(view.root).find((node) => node.tag === 'input')!, 'onChange', { target: { checked: true } })
    await flush()
    await openBulk()
    const original = element('data-popup', true)
    expect(original.props['model-value']).toBe(true)
    expect(original.props.count).toBe(2)
    const staleConfirm = original.props.onConfirm

    state.rows = [state.rows[1]]
    state.tasks([{ id: 'other', type: 'RESTORE', status: 'DONE', completedPaths: ['/trash/a'] }])
    await flush()
    expect(element('data-popup', true).props['model-value']).toBe(false)
    await staleConfirm()
    expect(state.purge).not.toHaveBeenCalled()

    await openBulk()
    const next = element('data-popup', true)
    expect(next.props['model-value']).toBe(true)
    expect(next.props.count).toBe(1)
    fire(next, 'onConfirm', {})
    expect(state.purge).toHaveBeenCalledExactlyOnceWith({ paths: ['/disk/.plain-trash/files/f-123-b.txt'] })
  } finally { view.unmount() }
})


it.each([false, true])('opens a trashed file and reuses row selection (phone: %s)', async (isPhone) => {
  const view = mountTrash(isPhone)
  try {
    await flush()
    const rows = () => nodes(view.root).filter(node => String(node.props.class).split(' ').includes(isPhone ? 'list-item-phone' : 'file-item'))
    const row = rows()[0]!
    expect(nodes(row).some(node => node.props.class?.split(' ').includes('image-container'))).toBe(true)
    expect(nodes(row).some(node => node.props['aria-label'] === 'info')).toBe(true)
    expect(content(row)).toContain(state.rows[0]!.path)
    if (isPhone) {
      const subtitle = nodes(row).find(node => node.props.class === 'subtitle-container')!
      expect(subtitle.children.filter(node => node.tag === 'span')).toHaveLength(1)
    }
    click(row)
    await flush()
    expect(state.preview).toHaveBeenCalledExactlyOnceWith('/text-file?id=' + encodeURIComponent('/disk/.plain-trash/files/f-123-a.txt'))
    expect(String(rows()[0]?.props.class)).not.toContain(' selected')

    click(nodes(rows()[0]!).find(node => node.tag === 'input')!)
    await flush()
    click(rows()[1]!)
    await flush()
    expect(rows().every(row => String(row.props.class).includes(' selected'))).toBe(true)
    expect(state.preview).toHaveBeenCalledTimes(1)
  } finally {
    view.unmount()
  }
})

it('plays the trash reference inline and exposes only the playback toggle', async () => {
  const path = '/disk/.plain-trash/files/f-123-a.wav'
  state.rows = [{ ...state.rows[0]!, name: 'a.wav', path }]
  const view = mountTrash()
  try {
    await flush()
    click(nodes(view.root).find(node => String(node.props.class).split(' ').includes('file-item'))!)
    await flush()
    expect(state.audio).toHaveBeenCalledWith(path, 12, expect.anything())
    const controls = nodes(view.root).find(node => node.props.class === 'file-audio-controls')!
    expect(nodes(controls).filter(node => node.tag === 'button')).toHaveLength(1)
  } finally { view.unmount() }
})

it.each(['restore', 'delete'])('moves a bulk %s to one background task on acceptance', async action => {
  const accepted = vi.fn()
  emitter.on('transfer_accepted', accepted)
  const completion = Promise.withResolvers<undefined>()
  const api = await import('@/lib/api/file-tasks')
  const wait = vi.spyOn(api, 'waitForFileTask').mockReturnValue(completion.promise)
  const receipt = { id: 'trash-task', status: 'QUEUED', completedPaths: [] }
  state.restore.mockResolvedValue({ data: { restoreFiles: receipt } })
  state.purge.mockResolvedValue({ data: { deleteFiles: receipt } })
  const view = mountTrash()
  try {
    await flush()
    fire(nodes(view.root).find(n => n.tag === 'input')!, 'onChange', { target: { checked: true } })
    await flush()
    click(nodes(view.root).find(n => n.props['aria-label'] === action)!)
    await flush()
    if (action === 'delete') {
      fire(nodes(view.root).find(n => n.props['data-popup'])!, 'onConfirm', {})
      await flush()
    }
    expect(wait).toHaveBeenCalledOnce()
    expect(accepted).toHaveBeenCalledOnce()
    expect(nodes(view.root).some(n => n.props.loading)).toBe(false)
    expect(content(view.root)).not.toContain('x_selected')
    expect(nodes(view.root).filter(n => n.props['aria-label'] === action).every(n => n.props.disabled)).toBe(true)
    completion.resolve(undefined)
    await flush()
    expect(nodes(view.root).filter(n => n.props['aria-label'] === action).every(n => !n.props.disabled)).toBe(true)
  } finally {
    completion.resolve(undefined)
    emitter.off('transfer_accepted', accepted)
    wait.mockRestore()
    view.unmount()
  }
})
