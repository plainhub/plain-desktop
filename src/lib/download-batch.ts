import { reactive } from 'vue'
import type { NativeTarget } from '@/lib/api/native-client'
import { copyDownload, downloadResources, type DownloadEvent } from '@/lib/download-dir'
import { readDesktopDirectories } from '@/lib/desktop-download-directories'
import { generateRecordId } from '@/lib/record-id.generated'
import { useMainStore } from '@/stores/main'
import { downloadBatches, type DownloadBatch, type DownloadItem } from '@/lib/transfer-progress'

export function startDownloads(target: NativeTarget, files: DownloadItem[], label: string) {
  const batch = reactive<DownloadBatch>({
    id: generateRecordId(), target, directory: '', label, totalFiles: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0), bytes: 0, done: 0,
    active: new Map(), failedItems: [],
  })
  downloadBatches.set(batch.id, batch)
  useMainStore().quick = 'upload'
  void runDownloads(batch, reactive(files))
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

  function saved(file: DownloadItem) {
    update(file, file.size, file.size)
    batch.active.delete(file.id)
    batch.done++
  }

  try {
    if (!batch.directory) [batch.directory] = await readDesktopDirectories()
  } catch (error) {
    files.forEach(file => fail(file, error))
    return
  }

  const native = files.filter(file => !file.source)
  function receive(event: DownloadEvent) {
    const file = native[event.index]
    if (event.kind === 'failed') fail(file, event.error)
    else if (event.kind === 'saved') saved(file)
    else {
      update(file, event.bytes, event.total)
      batch.active.set(file.id, file)
    }
  }
  if (native.length) {
    try {
      await downloadResources(batch.target, batch.directory, native.map(({ path, name }) => ({ path, name })), receive)
    } catch (error) {
      native.forEach(file => fail(file, error))
    }
  }
  for (const file of files) {
    if (!file.source) continue
    batch.active.set(file.id, file)
    try {
      await copyDownload(file.source, batch.directory, file.name)
      saved(file)
    } catch (error) { fail(file, error) }
  }
}
