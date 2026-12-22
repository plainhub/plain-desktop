import { watch } from 'vue'
import { deviceRouteId } from '@/lib/device/route'
import { downloadBatches, type DownloadBatch } from '@/lib/transfer-progress'

/**
 * Download records shown in the file tasks panel are kept in IndexedDB so they
 * survive a page reload. Everything is keyed by the active clientId, so each
 * device (desktop windows for different phones, web device routes) only sees
 * its own records. Only completed batches are stored, as plain data.
 */

export interface StoredDownloadRecord {
  id: string
  kind?: DownloadBatch['kind']
  directory: string
  label: string
  name?: string
  lastSavedPath?: string
  totalFiles: number
  totalBytes: number
  bytes: number
  createdAt: number
  updatedAt: number
}

const RECORD_LIMIT = 100

let clock = 0
/** Monotonic millisecond timestamps so tasks created in the same millisecond keep their order. */
export function nextTaskTime(): number {
  clock = Math.max(Date.now(), clock + 1)
  return clock
}

let ownClientId = ''
/** Desktop passes its own client id at bootstrap (it is not stored in localStorage). */
export function setOwnDownloadClientId(id: string) {
  ownClientId = id
}

/**
 * Active clientId: the device route id (desktop device windows, web device routes),
 * else this browser's / desktop's own id.
 */
export function activeDownloadClientId(): string {
  const route = deviceRouteId()
  if (route) return route
  if (ownClientId) return ownClientId
  try {
    return localStorage.getItem('client_id') ?? ''
  } catch {
    return ''
  }
}

export function downloadRecordsKey(clientId = activeDownloadClientId()) {
  return 'records:' + clientId
}

type StoreChange = { put?: unknown; delete?: boolean }

function changeStore(key: string, change?: StoreChange): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return resolve(undefined)
    const open = indexedDB.open('plainapp-downloads', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('directories')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('directories', change ? 'readwrite' : 'readonly')
      const store = tx.objectStore('directories')
      const request = store.get(key)
      if (change?.delete) store.delete(key)
      else if (change && 'put' in change) store.put(change.put, key)
      tx.oncomplete = () => {
        db.close()
        resolve(change?.delete ? undefined : request.result)
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

function isFinished(batch: DownloadBatch) {
  return batch.totalFiles > 0 && batch.done === batch.totalFiles
}

function toRecord(batch: DownloadBatch): StoredDownloadRecord {
  return {
    id: batch.id,
    kind: batch.kind,
    directory: batch.directory,
    label: batch.label,
    name: batch.name,
    lastSavedPath: batch.lastSavedPath,
    totalFiles: batch.totalFiles,
    totalBytes: batch.totalBytes,
    bytes: batch.bytes,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
  }
}

function fromRecord(record: StoredDownloadRecord): DownloadBatch {
  return {
    id: record.id,
    kind: record.kind,
    directory: record.directory ?? '',
    label: record.label ?? 'files',
    name: record.name,
    lastSavedPath: record.lastSavedPath,
    controls: new Set(),
    paused: false,
    totalFiles: record.totalFiles,
    totalBytes: record.totalBytes ?? 0,
    bytes: record.bytes ?? 0,
    done: record.totalFiles,
    active: new Map(),
    failedItems: [],
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function normalizeRecord(value: unknown): StoredDownloadRecord | null {
  if (!value || typeof value !== 'object') return null
  const record = value as StoredDownloadRecord
  if (typeof record.id !== 'string' || !record.id || !(record.totalFiles > 0)) return null
  const createdAt = Number(record.createdAt) || 0
  return { ...record, createdAt, updatedAt: Number(record.updatedAt) || createdAt }
}

let restored: Promise<void> | undefined
let writing = Promise.resolve()
let cleared = false

async function persistDownloadRecords() {
  if (cleared) return
  const records = [...downloadBatches.values()]
    .filter(isFinished)
    .map(toRecord)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, RECORD_LIMIT)
  const key = downloadRecordsKey()
  writing = writing.then(() => changeStore(key, { put: records })).then(() => undefined, () => undefined)
  await writing
}

/** Restores this clientId's completed download records once, then keeps IndexedDB in sync. */
export function restoreDownloadRecords(): Promise<void> {
  return restored ??= (async () => {
    let stored: unknown
    try {
      stored = await changeStore(downloadRecordsKey())
    } catch {
      stored = undefined
    }
    if (Array.isArray(stored)) {
      for (const value of stored) {
        const record = normalizeRecord(value)
        if (record && !downloadBatches.has(record.id)) downloadBatches.set(record.id, fromRecord(record))
      }
    }
    watch(
      () => [...downloadBatches.values()].filter(isFinished).map(batch => batch.id),
      (ids, previous) => {
        if (ids.length !== previous.length || ids.some((id, index) => id !== previous[index])) void persistDownloadRecords()
      },
    )
  })()
}

/** Logout: forget this clientId's download records. */
export async function clearDownloadRecordsForLogout(): Promise<void> {
  cleared = true
  downloadBatches.clear()
  await writing
  try {
    await changeStore(downloadRecordsKey(activeDownloadClientId()), { delete: true })
  } catch { /* storage unavailable */ }
}
