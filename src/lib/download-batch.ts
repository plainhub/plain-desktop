import { reactive } from 'vue'
import type { NativeTarget } from '@/lib/api/native-client'
import { controlDownload, downloadResources, type DownloadAction, type DownloadEvent } from '@/lib/download-dir'
import { readDesktopDirectories } from '@/lib/desktop-download-directories'
import { generateRecordId } from '@/lib/record-id.generated'
import { useMainStore } from '@/stores/main'
import { downloadBatches, type DownloadBatch, type DownloadItem } from '@/lib/transfer-progress'
import { showActionError } from '@/hooks/show-action-error'

type Entry = Pick<DownloadItem, 'name' | 'source'> & { size?: number }

export function startDownloads(target: NativeTarget, entries: Entry[], label: string) {
  const files = reactive(entries.map(({ source, name, size = 0 }, id) => ({ source, name, size, id, bytes: 0, error: '' })))
  const batch = reactive<DownloadBatch>({
    id: generateRecordId(), target, directory: '', label, totalFiles: files.length,
    name: files.length === 1 ? files[0].name : undefined,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0), bytes: 0, done: 0,
    active: new Map(), failedItems: [], controls: new Set(), paused: false,
  })
  downloadBatches.set(batch.id, batch)
  useMainStore().quick = 'upload'
  void runDownloads(batch, files)
}

export async function controlDownloads(batch: DownloadBatch, action: DownloadAction) {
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
  void runDownloads(batch, files)
}

async function runDownloads(batch: DownloadBatch, files: DownloadItem[]) {
  function fail(file: DownloadItem, error: unknown) {
    batch.active.delete(file.id)
    batch.bytes -= file.bytes
    file.bytes = 0
    file.error = String(error)
    batch.failedItems.push(file)
  }

  function update(file: DownloadItem, bytes: number, total: number) {
    batch.totalBytes += total - file.size
    batch.bytes += bytes - file.bytes
    file.size = total
    file.bytes = bytes
  }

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
    if (event.kind === 'failed') fail(file, event.error)
    else if (event.kind === 'saved') {
      update(file, file.size, file.size)
      batch.active.delete(file.id)
      batch.done++
      if (batch.done === batch.totalFiles) batch.lastSavedPath = event.path
    } else {
      update(file, event.bytes, event.total)
      batch.active.set(file.id, file)
    }
  }

  try {
    if (!batch.directory) [batch.directory] = await readDesktopDirectories()
    const requests = []
    for (const { name, source } of files) {
      requests.push({ name, ...(typeof source === 'function' ? await source() : source) })
    }
    if (downloadBatches.has(batch.id)) await downloadResources(batch.target, batch.directory, requests, receive)
  } catch (error) {
    files.forEach(file => fail(file, error))
  } finally {
    if (control !== undefined) batch.controls.delete(control)
  }
}
