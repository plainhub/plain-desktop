import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import { controlDownloads, retryDownloads, startBrowserDownloads, startGeneratedDownload } from '@/lib/download-batch'
import { downloadBatches, transferIndicator } from '@/lib/transfer-progress'
import { useDownload } from '@/hooks/files'
import { download, downloadWebImage } from '@/lib/api/file'
import TransferTaskItem from '@/components/TransferTaskItem.vue'
import TransferProgress from '@/components/TransferProgress.vue'
import TransferFailedList from '@/components/TransferFailedList.vue'
import toast from '@/components/toaster'
import TaskCard from '@/components/TaskCard.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const fixture = vi.hoisted(() => ({
  store: { quick: '' },
  invoke: vi.fn(),
  execute: vi.fn(),
  activeDirectory: null as any,
  authorize: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock('@/stores/main', () => ({ useMainStore: () => fixture.store }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/device/client-id', () => ({ getRemoteClientId: () => 'fixture' }))
vi.mock('@/lib/desktop-download-directories', () => ({ readDesktopDirectories: vi.fn(async () => ['/downloads']) }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: async () => 'scope', nativeGraphql: fixture.execute }))
vi.mock('@/lib/api/native-invoke', () => ({ invoke: fixture.invoke, Channel: class {} }))
vi.mock('@/lib/api/api', () => ({ getProxyUrl: (path: string) => 'https://fixture.invalid' + path, getApiHeaders: () => ({ 'c-id': '706c6169-0001-8000-8000-000000000011' }), getUrlToken: () => '' }))
vi.mock('@/hooks/native-resource-url', () => ({ isNativeResourceUrl: () => false }))
vi.mock('@/hooks/open-media', () => ({}))
vi.mock('@/lib/api/subscription-connection', () => ({}))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {} }))
vi.mock('@/lib/api/subscription-operations', () => ({}))
vi.mock('@/lib/api/query', () => ({}))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => fixture.execute }))
vi.mock('@/lib/api/mutation', () => ({ initMutation: vi.fn(), setTempValueGQL: 'setTempValue' }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/upload/upload-queue', () => ({
  pauseUploadsByBatch: vi.fn(() => []),
  resumeUploadsByBatch: vi.fn(),
  retryUploadsByBatch: vi.fn(),
  retryUploadTask: vi.fn(),
}))
vi.mock('@/lib/browser-download-directory', () => ({
  canPickDownloadDirectory: true,
  getActiveBrowserDownloadDirectory: vi.fn(async () => fixture.activeDirectory),
  authorizeBrowserDownloadDirectory: (...args: any[]) => fixture.authorize(...args),
  writeFileToBrowserDirectory: (...args: any[]) => fixture.writeFile(...args),
  formatBrowserDownloadDirectory: (entry: { handle: { name: string }; label?: string }) => entry.label?.trim() || entry.handle.name,
}))

clientTemplate(TaskCard, 'src/components/TaskCard.vue')
clientTemplate(TransferTaskItem, 'src/components/TransferTaskItem.vue')
clientTemplate(TransferProgress, 'src/components/TransferProgress.vue')
clientTemplate(TransferFailedList, 'src/components/TransferFailedList.vue')

afterEach(() => {
  downloadBatches.clear()
  fixture.store.quick = ''
  fixture.activeDirectory = null
  fixture.invoke.mockReset()
  fixture.execute.mockReset()
  fixture.authorize.mockReset()
  fixture.writeFile.mockReset()
  vi.mocked(toast).mockReset()
  vi.unstubAllGlobals()
})

it('tracks browser downloadEach progress in fileTasks with custom directory label and no toast', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('window', {})
  const dir = { handle: { name: 'github' }, label: '~/Projects/github' }
  fixture.activeDirectory = dir
  fixture.authorize.mockResolvedValue(dir)
  const writes: Array<PromiseWithResolvers<number>> = []
  const callbacks: Array<(p: { bytes: number; total: number }) => void> = []
  fixture.writeFile.mockImplementation((_handle: unknown, _url: string, _name: string, options: any) => {
    callbacks.push(options.onProgress)
    const deferred = Promise.withResolvers<number>()
    writes.push(deferred)
    return deferred.promise
  })

  const { downloadEach } = useDownload(ref(new Uint8Array(32).fill(1)))
  await downloadEach([
    { path: '/a.jpg', size: 100 },
    { path: '/b.jpg', size: 200 },
  ], 'images')

  expect(fixture.store.quick).toBe('')
  expect(downloadBatches.size).toBe(1)
  const batch = [...downloadBatches.values()][0]
  expect(batch.kind).toBe('browser')
  expect(batch.directory).toBe('~/Projects/github')
  expect(batch.totalFiles).toBe(2)
  expect(batch.totalBytes).toBe(300)
  expect(batch.lastSavedPath).toBeUndefined()

  await vi.waitFor(() => expect(writes).toHaveLength(1))
  callbacks[0]({ bytes: 60, total: 100 })
  expect(batch.bytes).toBe(60)
  expect(transferIndicator(downloadBatches.values())).toEqual({ active: 1, failures: 0, progress: 20 })
  writes[0].resolve(100)

  await vi.waitFor(() => expect(writes).toHaveLength(2))
  expect(batch.done).toBe(1)
  callbacks[1]({ bytes: 150, total: 200 })
  expect(transferIndicator(downloadBatches.values())).toEqual({ active: 1, failures: 0, progress: 83 })
  writes[1].resolve(200)

  await vi.waitFor(() => expect(batch.done).toBe(2))
  expect(batch.bytes).toBe(300)
  expect(transferIndicator(downloadBatches.values())).toEqual({ active: 0, failures: 0, progress: undefined })
  expect(toast).not.toHaveBeenCalled()
  expect(fixture.invoke).not.toHaveBeenCalled()
})

it('routes single-file download() into fileTasks when a Web directory is selected, and retries/cancels cleanly', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const dir = { handle: { name: 'exports' }, label: 'Work/exports' }
  fixture.activeDirectory = dir
  fixture.authorize.mockResolvedValue(dir)
  let attempts = 0
  fixture.writeFile.mockImplementation(async () => {
    attempts++
    if (attempts === 1) throw new Error('network lost')
    return 42
  })

  download('https://fixture.invalid/fs?id=1', 'note.md')
  await vi.waitFor(() => expect(downloadBatches.size).toBe(1))
  const batch = [...downloadBatches.values()][0]
  expect(fixture.store.quick).toBe('')
  expect(batch.name).toBe('note.md')
  await vi.waitFor(() => expect(batch.failedItems).toHaveLength(1))
  expect(batch.failedItems[0].error).toBe('network lost')
  expect(transferIndicator(downloadBatches.values())).toEqual({ active: 0, failures: 1, progress: undefined })

  retryDownloads(batch)
  await vi.waitFor(() => expect(batch.done).toBe(1))
  expect(batch.bytes).toBe(42)
  expect(batch.failedItems).toHaveLength(0)
  expect(toast).not.toHaveBeenCalled()

  // Cancel an active browser batch aborts its AbortSignal and removes the batch
  let receivedSignal: AbortSignal | undefined
  fixture.writeFile.mockImplementation((_h: unknown, _u: string, _n: string, options: any) => {
    receivedSignal = options.signal
    return new Promise(() => {})
  })
  const active = startBrowserDownloads([{ name: 'archive.zip', size: 100, source: { url: 'https://fixture.invalid/zip' } }], 'files', dir as any)
  await vi.waitFor(() => expect(receivedSignal).toBeDefined())
  await controlDownloads(active, 'cancel')
  expect(receivedSignal?.aborted).toBe(true)
  expect(downloadBatches.has(active.id)).toBe(false)
  expect(fixture.invoke).not.toHaveBeenCalled()
})

it('hides pause/resume for browser download batches in TransferTaskItem and routes cancel/retry', async () => {
  const dir = { handle: { name: 'github' }, label: '~/Projects/github' }
  fixture.activeDirectory = dir
  fixture.authorize.mockResolvedValue(dir)
  let signal: AbortSignal | undefined
  fixture.writeFile.mockImplementation((_h: unknown, _u: string, _n: string, options: any) => {
    signal = options.signal
    return new Promise(() => {})
  })

  const batch = startBrowserDownloads([{ name: 'clip.mp4', size: 100, source: { url: 'https://fixture.invalid/clip.mp4' } }], 'videos', dir as any)
  await vi.waitFor(() => expect(signal).toBeDefined())

  const { root, unmount } = renderView(TransferTaskItem, { batchId: batch.id, batch }, {
    VIconButton: { render() { return h('button', { 'aria-label': this.$attrs['aria-label'], onClick: this.$attrs.onClick }) } },
  })
  try {
    await flush()
    const buttons = nodes(root).filter(n => n.tag === 'button')
    expect(buttons.some(b => b.props['aria-label'] === 'pause')).toBe(false)
    expect(buttons.some(b => b.props['aria-label'] === 'resume')).toBe(false)
    expect(content(root)).toContain('~/Projects/github')
    const cancelBtn = buttons.find(b => b.props['aria-label'] === 'cancel')!
    expect(cancelBtn).toBeDefined()
    click(cancelBtn)
    await flush()
    expect(signal?.aborted).toBe(true)
    expect(downloadBatches.has(batch.id)).toBe(false)
  } finally {
    unmount()
  }
})

it('tracks browser downloadFiles (archive ZIP) in fileTasks and regenerates temp selection on retry', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const dir = { handle: { name: 'github' }, label: '~/Projects/github' }
  fixture.activeDirectory = dir
  fixture.authorize.mockResolvedValue(dir)
  let keySeq = 0
  fixture.execute.mockImplementation(async () => ({ data: { setTempValue: { key: 'temp-' + (++keySeq) } } }))
  const urls: string[] = []
  fixture.writeFile.mockImplementation(async (_h: unknown, url: string) => {
    urls.push(url)
    if (urls.length === 1) throw new Error('zip failed')
    return 512
  })

  const { downloadFiles } = useDownload(ref(new Uint8Array(32).fill(2)))
  await downloadFiles(['/a.jpg', '/b.jpg'])
  expect(fixture.store.quick).toBe('')
  expect(downloadBatches.size).toBe(1)
  const batch = [...downloadBatches.values()][0]
  expect(batch.name).toBe('download.zip')
  expect(batch.directory).toBe('~/Projects/github')
  await vi.waitFor(() => expect(batch.failedItems).toHaveLength(1))

  retryDownloads(batch)
  await vi.waitFor(() => expect(batch.done).toBe(1))
  expect(urls).toHaveLength(2)
  expect(urls[0]).toContain('/zip/files?id=')
  expect(urls[1]).not.toBe(urls[0])
  expect(batch.bytes).toBe(512)
  expect(toast).not.toHaveBeenCalled()
})

it('falls back to browser-native <a download> without a DownloadBatch when browser default is active', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('window', {})
  fixture.activeDirectory = null
  const links: Array<{ download: string; href: string; click: ReturnType<typeof vi.fn> }> = []
  vi.stubGlobal('document', {
    createElement: () => {
      const link = { download: '', href: '', style: {}, click: vi.fn(), remove: vi.fn() }
      links.push(link)
      return link
    },
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
  })

  download('https://fixture.invalid/fs?id=default', 'note.md')
  await vi.waitFor(() => expect(links.some(link => link.click.mock.calls.length)).toBe(true))
  expect(links.find(link => link.click.mock.calls.length)!.download).toBe('note.md')

  const { downloadEach } = useDownload(ref(new Uint8Array(32).fill(1)))
  await downloadEach([{ path: '/a.jpg', size: 100 }], 'images')
  expect(links.filter(link => link.click.mock.calls.length).length).toBeGreaterThanOrEqual(2)
  expect(downloadBatches.size).toBe(0)
  expect(fixture.store.quick).not.toBe('upload')
  expect(fixture.writeFile).not.toHaveBeenCalled()
})

it('writes a generated file to the authorized folder', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const handle = { name: 'Chosen' }
  const blob = new Blob(['fixture'])
  fixture.authorize.mockResolvedValueOnce({ handle })
  fixture.writeFile.mockResolvedValueOnce(blob.size)
  const { batch, finished } = startGeneratedDownload('bookmarks.html', async () => blob)
  await finished
  expect(fixture.writeFile).toHaveBeenCalledExactlyOnceWith(handle, blob, 'bookmarks.html', expect.anything())
  expect(batch).toMatchObject({ directory: 'Chosen', done: 1, bytes: blob.size })
})

it.each(['http', 'https'])('passes the full %s image URL to the desktop copy operation', async scheme => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.useFakeTimers()
  const url = scheme + '://images.example.org/landscape.png?size=full&v=1%2B2'
  fixture.execute.mockResolvedValueOnce({ data: { copyFileToDirectory: '/downloads/landscape.png' } })
  try {
    await downloadWebImage(url)
    expect(fixture.execute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      variables: { source: url, directory: '/downloads', name: 'landscape.png' },
    }), expect.any(Number))
  } finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
})

it('reports external download errors without saving the server error page', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const handle = { name: 'Chosen' }
  fixture.authorize.mockResolvedValueOnce({ handle })
  const fetchImage = vi.fn(async () => new Response('Missing', { status: 404 }))
  vi.stubGlobal('fetch', fetchImage)
  const url = 'https://images.example.org/fs?size=full'
  await downloadWebImage(url)
  expect(fetchImage).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }))
  expect([...downloadBatches.values()][0]?.failedItems[0]?.error).toContain('404')
  expect(fixture.writeFile).not.toHaveBeenCalled()
})
