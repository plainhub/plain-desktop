import { reactive } from 'vue'
import type { NativeTarget } from '@/lib/api/native-client'
import { controlDownload, downloadResources, type DownloadAction, type DownloadEvent, type DownloadSource } from '@/lib/download-dir'
import { readDesktopDirectories } from '@/lib/desktop-download-directories'
import {
  authorizeBrowserDownloadDirectory,
  formatBrowserDownloadDirectory,
  writeFileToBrowserDirectory,
  type BrowserDownloadDirectory,
} from '@/lib/browser-download-directory'
import { generateRecordId } from '@/lib/record-id.generated'
import { downloadBatches, type BrowserDownloadSource, type DownloadBatch, type DownloadItem } from '@/lib/transfer-progress'
import { nextTaskTime } from '@/lib/download-records'
import { showActionError } from '@/hooks/show-action-error'

type Entry = { name: string; source: DownloadSource | (() => Promise<DownloadSource>); size?: number }
export type BrowserEntry = { name: string; source: BrowserDownloadSource | (() => Promise<BrowserDownloadSource>); size?: number }

export function startDownloads(target: NativeTarget, entries: Entry[], label: string) {
  const files = reactive<DownloadItem[]>(entries.map(({ source, name, size = 0 }, id) => ({ source, name, size, id, bytes: 0, error: '' })))
  const batch = reactive<DownloadBatch>({
    id: generateRecordId(), kind: 'native', target, directory: '', label, totalFiles: files.length,
    name: files.length === 1 ? files[0].name : undefined,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0), bytes: 0, done: 0,
    active: new Map(), failedItems: [], controls: new Set(), paused: false,
    createdAt: nextTaskTime(), updatedAt: 0,
  })
  batch.updatedAt = batch.createdAt
  downloadBatches.set(batch.id, batch)
  void runDownloads(batch, files)
}

export function startBrowserDownloads(entries: BrowserEntry[], label = 'files', directory?: BrowserDownloadDirectory, archive?: { id: string; release: () => Promise<void> }) {
  const files = reactive<DownloadItem[]>(entries.map(({ source, name, size = 0 }, id) => ({ source, name, size, id, bytes: 0, error: '' })))
  const batch = reactive<DownloadBatch>({
    id: archive?.id ?? generateRecordId(), releaseArchive: archive?.release, kind: 'browser', directory: directory ? formatBrowserDownloadDirectory(directory) : '',
    label, totalFiles: files.length,
    name: files.length === 1 ? files[0].name : undefined,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0), bytes: 0, done: 0,
    active: new Map(), failedItems: [], controls: new Set(), paused: false,
    createdAt: nextTaskTime(), updatedAt: 0,
  })
  batch.updatedAt = batch.createdAt
  downloadBatches.set(batch.id, batch)
  void runBrowserDownloads(batch, files, directory)
  return batch
}

export async function controlDownloads(batch: DownloadBatch, action: DownloadAction) {
  if (batch.kind === 'browser') {
    if (action === 'cancel') {
      downloadBatches.delete(batch.id)
      batch.abortController?.abort()
      await releaseArchive(batch)
    }
    return
  }
  try {
    await Promise.all([...batch.controls].map(id => controlDownload(id, action)))
    if (action === 'cancel') downloadBatches.delete(batch.id)
    else batch.paused = action === 'pause'
  } catch (error) {
    showActionError(error)
  }
}

export function retryDownloads(batch: DownloadBatch, item?: DownloadItem) {
  const files = item ? [item] : batch.failedItems
  batch.failedItems = item ? batch.failedItems.filter(file => file.id !== item.id) : []
  for (const file of files) file.error = ''
  if (batch.kind === 'browser') void runBrowserDownloads(batch, files)
  else void runDownloads(batch, files)
}

function failFile(batch: DownloadBatch, file: DownloadItem, error: unknown) {
  batch.active.delete(file.id)
  batch.bytes -= file.bytes
  file.bytes = 0
  file.error = error instanceof Error ? error.message : String(error)
  batch.failedItems.push(file)
}

function updateFileProgress(batch: DownloadBatch, file: DownloadItem, bytes: number, total: number) {
  batch.totalBytes += total - file.size
  batch.bytes += bytes - file.bytes
  file.size = total
  file.bytes = bytes
}

async function runDownloads(batch: DownloadBatch, files: DownloadItem[]) {
  let control: number | undefined
  function receive(event: DownloadEvent) {
    if (event.kind === 'ready') {
      control = event.id
      batch.controls.add(control)
      if (!downloadBatches.has(batch.id)) void controlDownload(control, 'cancel').catch(showActionError)
      else if (batch.paused) void controlDownload(control, 'pause').catch(showActionError)
      return
    }
    const file = files[event.index]
    if (event.kind === 'failed') failFile(batch, file, event.error)
    else if (event.kind === 'saved') {
      updateFileProgress(batch, file, file.size, file.size)
      batch.active.delete(file.id)
      batch.done++
      batch.updatedAt = nextTaskTime()
      if (batch.done === batch.totalFiles) batch.lastSavedPath = event.path
    } else {
      updateFileProgress(batch, file, event.bytes, event.total)
      batch.active.set(file.id, file)
    }
  }

  try {
    if (!batch.directory) [batch.directory] = await readDesktopDirectories()
    const requests = []
    for (const { name, source } of files) {
      const resolved = typeof source === 'function' ? await source() : source
      requests.push({ name, ...(resolved as DownloadSource) })
    }
    if (downloadBatches.has(batch.id) && batch.target) await downloadResources(batch.target, batch.directory, requests, receive)
  } catch (error) {
    files.forEach(file => failFile(batch, file, error))
  } finally {
    if (control !== undefined) batch.controls.delete(control)
  }
}

async function releaseArchive(batch: DownloadBatch) {
  const release = batch.releaseArchive
  batch.releaseArchive = undefined
  if (release) await release().catch(showActionError)
}

async function runBrowserDownloads(batch: DownloadBatch, files: DownloadItem[], initialDirectory?: BrowserDownloadDirectory) {
  const abortController = new AbortController()
  batch.abortController = abortController
  const isCancelled = () => abortController.signal.aborted || !downloadBatches.has(batch.id)

  try {
    const entry = await authorizeBrowserDownloadDirectory(initialDirectory)
    if (isCancelled()) return
    if (!entry) throw new Error('Download directory not selected')
    batch.directory = formatBrowserDownloadDirectory(entry)

    for (const file of files) {
      if (isCancelled()) return
      try {
        const resolved = typeof file.source === 'function' ? await file.source() : file.source
        if (isCancelled()) return
        const { url } = resolved as BrowserDownloadSource
        batch.active.set(file.id, file)
        const writtenBytes = await writeFileToBrowserDirectory(entry.handle, url, file.name, {
          signal: abortController.signal,
          onProgress: ({ bytes, total }) => {
            if (isCancelled()) return
            const nextTotal = total > 0 ? total : file.size
            updateFileProgress(batch, file, bytes, nextTotal)
          },
        })
        if (isCancelled()) return
        const finalSize = file.size > 0 ? Math.max(file.size, writtenBytes) : writtenBytes
        updateFileProgress(batch, file, finalSize, finalSize)
        batch.active.delete(file.id)
        batch.done++
        batch.updatedAt = nextTaskTime()
      } catch (error) {
        if (isCancelled()) return
        failFile(batch, file, error)
      }
    }
  } catch (error) {
    if (!isCancelled()) {
      files.forEach(file => failFile(batch, file, error))
    }
  } finally {
    if (batch.abortController === abortController) batch.abortController = undefined
    if (batch.done === batch.totalFiles) await releaseArchive(batch)
  }
}
