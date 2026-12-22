import { reactive } from 'vue'
import type { NativeTarget } from '@/lib/api/native-client'
import { getDirFromPath } from '@/lib/file-path'
import { saveBrowserLink } from '@/lib/api/file'
import { controlDownload, downloadResources, saveBlobToDir, type DownloadAction, type DownloadEvent, type DownloadSource } from '@/lib/download-dir'
import { readDesktopDirectories } from '@/lib/desktop-download-directories'
import {
  authorizeBrowserDownloadDirectory,
  formatBrowserDownloadDirectory,
  writeFileToBrowserDirectory,
  type BrowserDownloadDirectory,
} from '@/lib/browser-download-directory'
import { generateRecordId } from '@/lib/record-id.generated'
import { downloadBatches, type BrowserDownloadSource, type GeneratedDownload, type DownloadBatch, type DownloadItem } from '@/lib/transfer-progress'
import { nextTaskTime } from '@/lib/download-records'
import { showActionError } from '@/hooks/show-action-error'

type Entry = { name: string; source: DownloadSource | (() => Promise<DownloadSource>); size?: number }
export type BrowserEntry = { name: string; source: BrowserDownloadSource | (() => Promise<BrowserDownloadSource>); size?: number }

function createBatch(
  entries: { name: string; source: DownloadItem['source']; size?: number }[],
  label: string,
  options: Partial<Pick<DownloadBatch, 'kind' | 'target' | 'releaseArchive' | 'id' | 'directory'>>,
) {
  const files = reactive<DownloadItem[]>(entries.map(({ source, name, size = 0 }, id) => ({ source, name, size, id, bytes: 0, error: '' })))
  const createdAt = nextTaskTime()
  const batch = reactive<DownloadBatch>({
    ...options, id: options.id ?? generateRecordId(), directory: options.directory ?? '', label, totalFiles: files.length,
    name: files.length === 1 ? files[0].name : undefined,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0), bytes: 0, done: 0,
    active: new Map(), failedItems: [], controls: new Set(), paused: false,
    createdAt, updatedAt: createdAt,
  })
  downloadBatches.set(batch.id, batch)
  return { batch, files }
}

export function startDownloads(target: NativeTarget, entries: Entry[], label: string) {
  const { batch, files } = createBatch(entries, label, { kind: 'native', target })
  void runDownloads(batch, files)
}

export function startBrowserDownloads(entries: BrowserEntry[], label = 'files', directory?: BrowserDownloadDirectory, archive?: { id: string; release: () => Promise<void> }) {
  const { batch, files } = createBatch(entries, label, {
    kind: 'browser', id: archive?.id, releaseArchive: archive?.release, directory: directory && formatBrowserDownloadDirectory(directory),
  })
  void runClientDownloads(batch, files, directory)
  return batch
}

export function startGeneratedDownload(name: string, generate: GeneratedDownload['generate']) {
  const { batch, files } = createBatch([{ name, source: { generate } }], 'files', { kind: 'generated' })
  return { batch, finished: runClientDownloads(batch, files) }
}

export async function controlDownloads(batch: DownloadBatch, action: DownloadAction) {
  if (batch.kind === 'browser' || batch.kind === 'generated') {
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
  if (batch.kind === 'browser' || batch.kind === 'generated') void runClientDownloads(batch, files)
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

function finishFile(batch: DownloadBatch, file: DownloadItem, size: number, path?: string) {
  updateFileProgress(batch, file, size, size)
  batch.active.delete(file.id)
  batch.done++
  batch.updatedAt = nextTaskTime()
  if (path && batch.done === batch.totalFiles) batch.lastSavedPath = path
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
      finishFile(batch, file, file.size, event.path)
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

async function runClientDownloads(batch: DownloadBatch, files: DownloadItem[], initialDirectory?: BrowserDownloadDirectory) {
  const abortController = new AbortController()
  batch.abortController = abortController
  const isCancelled = () => abortController.signal.aborted || !downloadBatches.has(batch.id)

  async function writeBrowserFile(entry: BrowserDownloadDirectory, file: DownloadItem, source: string | Blob) {
    const written = await writeFileToBrowserDirectory(entry.handle, source, file.name, {
      signal: abortController.signal,
      onProgress: ({ bytes, total }) => {
        if (!isCancelled()) updateFileProgress(batch, file, bytes, total > 0 ? total : file.size)
      },
    })
    if (!isCancelled()) finishFile(batch, file, Math.max(file.size, written))
  }

  try {
    const generated = batch.kind === 'generated'
    const entry = generated && __IS_TAURI__ ? null : await authorizeBrowserDownloadDirectory(initialDirectory)
    if (isCancelled()) return
    if (!entry && !generated) throw new Error('Download directory not selected')
    if (entry) batch.directory = formatBrowserDownloadDirectory(entry)

    for (const file of files) {
      if (isCancelled()) return
      try {
        const source = typeof file.source === 'function' ? await file.source() : file.source
        if (isCancelled()) return
        batch.active.set(file.id, file)
        if ('generate' in source) {
          const blob = await source.generate(abortController.signal)
          if (isCancelled()) return
          if (__IS_TAURI__) {
            const path = await saveBlobToDir(blob, file.name)
            batch.directory = getDirFromPath(path)
            finishFile(batch, file, blob.size, path)
          } else if (entry) {
            await writeBrowserFile(entry, file, blob)
          } else {
            const url = URL.createObjectURL(blob)
            setTimeout(() => URL.revokeObjectURL(url), 2000)
            saveBrowserLink(url, file.name)
            finishFile(batch, file, blob.size)
          }
        } else if (entry && 'url' in source) {
          await writeBrowserFile(entry, file, source.url)
        }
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
