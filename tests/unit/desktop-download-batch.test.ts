import { expect, it, vi } from 'vitest'
import { controlDownloads, retryDownloads } from '@/lib/download-batch'
import { downloadBatches, transferIndicator } from '@/lib/transfer-progress'
import { ref } from 'vue'
import { useSelectable } from '@/hooks/list'
import { useMediaDownload } from '@/hooks/media-download'
import { useDownload } from '@/hooks/files'
import { download } from '@/lib/api/file'
import { DataType } from '@/lib/data'

const fixture = vi.hoisted(() => ({ invoke: vi.fn(), execute: vi.fn(), directories: vi.fn(async () => ['/downloads']), store: { quick: '' } }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null) }) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => fixture.store }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/device/client-id', () => ({ getRemoteClientId: () => 'fixture' }))
vi.mock('@/lib/desktop-download-directories', () => ({ readDesktopDirectories: fixture.directories }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: async () => 'scope' }))
vi.mock('@/lib/api/native-invoke', async () => ({ invoke: fixture.invoke, ...await import('../helpers/download-channel') }))
vi.mock('@/lib/api/api', () => ({ getProxyUrl: (path: string) => 'https://fixture.invalid'+path }))
vi.mock('@/hooks/native-resource-url', () => ({ isNativeResourceUrl: () => false }))
vi.mock('@/lib/api/file', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/api/file')>(), download: vi.fn(), getFileId: (_: unknown, path: string) => path }))
vi.mock('@/hooks/open-media', () => ({}))
vi.mock('@/lib/api/subscription-connection', () => ({}))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {} }))
vi.mock('@/lib/api/subscription-operations', () => ({}))
vi.mock('@/lib/api/query', () => ({}))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => fixture.execute }))
vi.mock('@/lib/api/mutation', () => ({ initMutation: vi.fn(), setTempValueGQL: 'setTempValue' }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

it('dispatches 200 selected videos as one desktop batch with one destination lookup', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.useFakeTimers()
  try {
    const items = ref(Array.from({ length: 200 }, (_, i) => ({ id: String(i), title: i+'.mp4', path: '/videos/'+i+'.mp4', size: 100 })))
    const selection = useSelectable(items)
    selection.selectAll()
    const downloads = useMediaDownload({ dataType: DataType.VIDEO, q: ref('') }, items, selection)
    fixture.invoke.mockReturnValue(new Promise(() => {}))
    void downloads.each()
    await vi.advanceTimersByTimeAsync(50000)
    expect(fixture.invoke).toHaveBeenCalledTimes(1)
    expect(fixture.directories).toHaveBeenCalledTimes(1)
    expect(fixture.invoke.mock.calls[0][1].files).toHaveLength(200)
    expect(fixture.store.quick).toBe('')
    const batch = [...downloadBatches.values()][0]
    const channel = fixture.invoke.mock.calls[0][1].channel
    channel.onmessage({ kind: 'progress', index: 0, bytes: 25, total: 100 })
    expect(batch.active.get(0)?.bytes).toBe(25)
    channel.onmessage({ kind: 'progress', index: 0, bytes: 75, total: 100 })
    expect(batch.bytes).toBe(75)
    for (let index = 0; index < 199; index++) channel.onmessage({ kind: 'saved', index, path: '/downloads/'+index+'.mp4' })
    expect(transferIndicator(downloadBatches.values())).toEqual({ active: 1, failures: 0, progress: 99 })
    channel.onmessage({ kind: 'failed', index: 199, error: 'fixture' })
    expect(batch.done).toBe(199)
    expect(batch.lastSavedPath).toBeUndefined()
    expect(transferIndicator(downloadBatches.values())).toEqual({ active: 0, failures: 1, progress: undefined })
    expect(batch.failedItems.map(file => file.name)).toEqual(['199.mp4'])
    retryDownloads(batch)
    await vi.advanceTimersByTimeAsync(0)
    const retry = fixture.invoke.mock.calls[1][1]
    expect(retry.files).toEqual([{ path: '/videos/199.mp4', name: '199.mp4' }])
    expect(fixture.directories).toHaveBeenCalledTimes(1)
    retry.channel.onmessage({ kind: 'saved', index: 0, path: '/downloads/199 (1).mp4' })
    expect(batch.lastSavedPath).toBe('/downloads/199 (1).mp4')
    expect(batch.done).toBe(200)
    expect(batch.bytes).toBe(20000)
    expect(transferIndicator(downloadBatches.values())).toEqual({ active: 0, failures: 0, progress: undefined })
  } finally {
    downloadBatches.clear()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('opens one transfer for the selected videos archive and retries the original selection', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  fixture.invoke.mockClear()
  fixture.store.quick = ''
  try {
    const items = ref(['a','b'].map(id => ({ id, title: id, path: '/videos/'+id, size: 100 })))
    const selection = useSelectable(items)
    selection.selectAll()
    useMediaDownload({ dataType: DataType.VIDEO, q: ref('') }, items, selection).selected()
    expect(downloadBatches.size).toBe(1)
    expect(fixture.store.quick).toBe('')
    const batch = [...downloadBatches.values()][0]
    expect(batch.totalFiles).toBe(1)
    expect(transferIndicator(downloadBatches.values())).toEqual({ active: 1, failures: 0, progress: undefined })
    await vi.waitFor(() => expect(fixture.invoke).toHaveBeenCalledTimes(1))
    const { files, channel, target } = fixture.invoke.mock.calls[0][1]
    expect(target).toEqual({ kind: 'PEER', peerId: 'fixture' })
    expect(files).toEqual([{ name: expect.stringMatching(/\.zip$/), archive: { type: 'VIDEO', query: 'ids:a,b' } }])
    channel.onmessage({ kind: 'progress', index: 0, bytes: 15, total: 60 })
    expect(transferIndicator(downloadBatches.values())).toEqual({ active: 1, failures: 0, progress: 25 })
    channel.onmessage({ kind: 'failed', index: 0, error: 'lost' })
    retryDownloads(batch)
    await vi.waitFor(() => expect(fixture.invoke).toHaveBeenCalledTimes(2))
    const retry = fixture.invoke.mock.calls[1][1]
    expect(retry.files).toEqual(files)
    retry.channel.onmessage({ kind: 'saved', index: 0, path: '/downloads/archive.zip' })
    expect(batch.lastSavedPath).toBe('/downloads/archive.zip')
    expect(batch.done).toBe(1)
    expect(batch.bytes).toBe(60)
  } finally {
    downloadBatches.clear()
    vi.unstubAllGlobals()
  }
})

it.each(['archive', 'individual'])('pauses, resumes and cancels only the active %s download', async mode => {
  vi.stubGlobal('__IS_TAURI__', true)
  fixture.invoke.mockReset().mockImplementation(command => command === 'native_resource_download' ? new Promise(() => {}) : Promise.resolve())
  try {
    const items = ref(['a', 'b'].map(id => ({ id, title: id, path: '/videos/' + id, size: 100 })))
    const selection = useSelectable(items)
    selection.selectAll()
    const downloads = useMediaDownload({ dataType: DataType.VIDEO, q: ref('') }, items, selection)
    if (mode === 'archive') downloads.selected()
    else await downloads.each()
    await vi.waitFor(() => expect(fixture.invoke).toHaveBeenCalledTimes(1))
    const batch = [...downloadBatches.values()][0]
    const channel = fixture.invoke.mock.calls[0][1].channel
    channel.onmessage({ kind: 'ready', id: 12 })
    channel.onmessage({ kind: 'progress', index: 0, bytes: 12, total: 100 })
    for (const action of ['pause', 'resume', 'cancel'] as const) {
      await controlDownloads(batch, action)
      expect(fixture.invoke).toHaveBeenLastCalledWith('native_resource_download_control', { scope: 'scope', id: 12, action })
      expect(batch.paused).toBe(action === 'pause')
      expect(batch.bytes).toBe(12)
    }
    expect(downloadBatches.size).toBe(0)
  } finally {
    downloadBatches.clear()
    vi.unstubAllGlobals()
  }
})

it('renews consumed file selections for archive retries and sends directories as archive sources', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  fixture.invoke.mockReset()
  fixture.execute.mockImplementation(async (_query, { key }) => ({ data: { setTempValue: { key } } }))
  try {
    const downloads = useDownload(ref(null))
    await downloads.downloadFiles(['/first', '/second'])
    await vi.waitFor(() => expect(fixture.invoke).toHaveBeenCalledTimes(1))
    const initial = fixture.invoke.mock.calls[0][1]
    initial.channel.onmessage({ kind: 'failed', index: 0, error: 'lost' })
    retryDownloads([...downloadBatches.values()][0])
    await vi.waitFor(() => expect(fixture.invoke).toHaveBeenCalledTimes(2))
    const retry = fixture.invoke.mock.calls[1][1]
    expect(retry.files[0].archive.id).not.toBe(initial.files[0].archive.id)
    expect(fixture.execute.mock.calls.map(([, variables]) => JSON.parse(variables.value))).toEqual(
      Array(2).fill([{ path: '/first' }, { path: '/second' }]))
    await downloads.downloadDir('/album')
    await vi.waitFor(() => expect(fixture.invoke).toHaveBeenCalledTimes(3))
    expect(fixture.invoke.mock.calls[2][1].files).toEqual([{ name: 'album.zip', directory: '/album' }])
  } finally {
    downloadBatches.clear()
    vi.unstubAllGlobals()
  }
})

it('keeps browser archives on the web download path', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  fixture.invoke.mockClear()
  try {
    const items = ref(['a', 'b'].map(id => ({ id, title: id, path: '/videos/' + id, size: 100 })))
    const selection = useSelectable(items)
    selection.selectAll()
    useMediaDownload({ dataType: DataType.VIDEO, q: ref('') }, items, selection).selected()
    expect(download).toHaveBeenCalledWith(expect.stringContaining('/zip/files?id='), expect.stringMatching(/\.zip$/))
    expect(downloadBatches.size).toBe(0)
    expect(fixture.invoke).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('exports the selected file row through the active peer and stops on dialog cancellation', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  fixture.invoke.mockReset().mockResolvedValue(null)
  try {
    const path = 'content://media/external/images/photo.jpg'
    await useDownload(ref(null)).downloadFileAs({ path })
    expect(fixture.invoke).toHaveBeenCalledExactlyOnceWith('native_resource_save_as', {
      path, name: 'photo.jpg', target: { kind: 'PEER', peerId: 'fixture' }, scope: 'scope',
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
