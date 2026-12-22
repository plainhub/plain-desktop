import { reactive } from 'vue'
import type { NativeTarget } from '@/lib/api/native-client'
import type { IUploadItem } from '@/stores/temp'
import type { BatchProgress } from '@/lib/upload/batch-progress'
import type { DownloadSource } from '@/lib/download-dir'

export type BrowserDownloadSource = { url: string }

export type GeneratedDownload = { generate: (signal: AbortSignal) => Promise<Blob> }

export interface DownloadItem {
  id: number
  name: string
  size: number
  source: DownloadSource | BrowserDownloadSource | GeneratedDownload | (() => Promise<DownloadSource | BrowserDownloadSource>)
  bytes: number
  error: string
}

export interface DownloadBatch {
  id: string
  kind?: 'native' | 'browser' | 'generated'
  target?: NativeTarget
  directory: string
  label: string
  name?: string
  lastSavedPath?: string
  controls: Set<number>
  abortController?: AbortController
  releaseArchive?: () => Promise<void>
  paused: boolean
  totalFiles: number
  totalBytes: number
  bytes: number
  done: number
  active: Map<number, DownloadItem>
  failedItems: DownloadItem[]
  /** Monotonic creation / last status change times, used for newest-first ordering. */
  createdAt: number
  updatedAt: number
}

export const downloadBatches = reactive(new Map<string, DownloadBatch>())

export type TransferBatch = BatchProgress | DownloadBatch

export type TransferItem = IUploadItem | DownloadItem

export function transferFileName(item: TransferItem) {
  return 'file' in item ? item.relativePath || item.fileName || item.file.name : item.name
}

export function transferredBytes(batch: TransferBatch) {
  return 'uploadedBytes' in batch ? batch.uploadedBytes : batch.bytes
}

export function percent(bytes: number, total: number) {
  return total > 0 ? Math.min(100, Math.floor(bytes / total * 100)) : 0
}

export function transferIndicator(batches: Iterable<TransferBatch>) {
  let total = 0
  let bytes = 0
  let failures = 0
  let active = 0
  let known = true
  for (const batch of batches) {
    if (batch.done === batch.totalFiles) continue
    failures += batch.failedItems.length
    if (batch.done + batch.failedItems.length >= batch.totalFiles) continue
    active++
    known &&= batch.totalBytes > 0
    total += batch.totalBytes
    bytes += transferredBytes(batch)
  }
  return { active, failures, progress: known && total ? percent(bytes, total) : undefined }
}
