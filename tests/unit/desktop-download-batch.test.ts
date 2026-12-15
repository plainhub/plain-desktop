import { expect, it, vi } from 'vitest'
import { retryDownloads } from '@/lib/download-batch'
import { downloadBatches, transferIndicator } from '@/lib/transfer-progress'
import { ref } from 'vue'
import { useSelectable } from '@/hooks/list'
import { useMediaDownload } from '@/hooks/media-download'
import { DataType } from '@/lib/data'

const fixture = vi.hoisted(() => ({ invoke: vi.fn(), directories: vi.fn(async () => ['/downloads']), store: { quick: '' } }))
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
vi.mock('@/lib/api/file', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/api/file')>(), getFileId: (_: unknown, path: string) => path }))
vi.mock('@/hooks/open-media', () => ({}))
vi.mock('@/lib/api/subscription-connection', () => ({}))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {} }))
vi.mock('@/lib/api/subscription-operations', () => ({}))
vi.mock('@/lib/api/query', () => ({}))
vi.mock('@/lib/api/mutation', () => ({ initMutation: vi.fn() }))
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
    expect(fixture.store.quick).toBe('upload')
    const batch = [...downloadBatches.values()][0]
    const channel = fixture.invoke.mock.calls[0][1].channel
    channel.onmessage({ kind: 'progress', index: 0, bytes: 25, total: 100 })
    expect(batch.active.get(0)?.bytes).toBe(25)
    channel.onmessage({ kind: 'progress', index: 0, bytes: 75, total: 100 })
    expect(batch.bytes).toBe(75)
    for (let index = 0; index < 199; index++) channel.onmessage({ kind: 'saved', index, path: '/downloads/'+index+'.mp4' })
    expect(transferIndicator(downloadBatches.values())).toBe('99%')
    channel.onmessage({ kind: 'failed', index: 199, error: 'fixture' })
    expect(batch.done).toBe(199)
    expect(transferIndicator(downloadBatches.values())).toBe('1 !')
    expect(batch.failedItems.map(file => file.name)).toEqual(['199.mp4'])
    retryDownloads(batch)
    await vi.advanceTimersByTimeAsync(0)
    const retry = fixture.invoke.mock.calls[1][1]
    expect(retry.files).toEqual([{ path: '/videos/199.mp4', name: '199.mp4' }])
    expect(fixture.directories).toHaveBeenCalledTimes(1)
    retry.channel.onmessage({ kind: 'saved', index: 0, path: '/downloads/199.mp4' })
    expect(batch.done).toBe(200)
    expect(batch.bytes).toBe(20000)
    expect(transferIndicator(downloadBatches.values())).toBe('')
  } finally {
    downloadBatches.clear()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
