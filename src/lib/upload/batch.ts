import { useTempStore, type IUploadItem } from '@/stores/temp'
import { compareLocale } from '@/lib/array'
import { keyOf, removeUploadBatch, type BatchProgress } from './batch-progress'
import { removeUploadsByBatch } from './upload-queue'

export { keyOf } from './batch-progress'

export function removeUploadHistory(batchId: string) {
  const store = useTempStore()
  removeUploadsByBatch(batchId)
  store.uploads = store.uploads.filter(item => keyOf(item) !== batchId)
  removeUploadBatch(batchId)
}

export const batchCreatedAt = (items: IUploadItem[]) => {
  let min = ''
  for (const it of items) {
    const v = it.createdAt ?? ''
    if (!min || v < min) min = v
  }
  return min
}

export function batchStatsFromProgress(agg: BatchProgress) {
  let status = 'created'
  if (agg.uploading > 0) status = 'uploading'
  else if (agg.saving > 0) status = 'saving'
  else if (agg.pending > 0) status = 'pending'
  else if (agg.error > 0) status = 'error'
  else if (agg.paused > 0 && agg.paused + agg.done + agg.canceled === agg.totalFiles) status = 'paused'
  else if (agg.totalFiles > 0 && agg.done + agg.canceled === agg.totalFiles) status = 'done'
  return {
    status,
    canPause: agg.uploading + agg.pending - agg.pausingUploading - agg.pausingPending > 0,
    canResume: agg.paused - agg.pausingPaused > 0,
    isPausing:
      agg.pausingCreated + agg.pausingPending + agg.pausingUploading + agg.pausingSaving + agg.pausingPaused > 0,
  }
}

const sortKeys = new Map([
  ['uploading', 0],
  ['saving', 1],
  ['pending', 2],
  ['paused', 3],
  ['created', 4],
])

export function sortedUploads(batches: Map<string, BatchProgress>) {
  return Array.from(batches, ([id, batch]) => ({
    id, kind: 'upload_batch' as const, batch,
    order: sortKeys.get(batchStatsFromProgress(batch).status) ?? 5,
  })).sort((a, b) => a.order - b.order || compareLocale(a.batch.createdAt, b.batch.createdAt))
}
