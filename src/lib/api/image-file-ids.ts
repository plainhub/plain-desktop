import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { resourceId } from './resource-link'

const LIMIT = 4000
const BATCH_SIZE = 50
const SLOT_COUNT = LIMIT / BATCH_SIZE
const storageKey = (slot: number) => `image-file-ids:${slot}`

type Entry = [mediaId: string, fileId: string]
type Batch = { session: string; sequence: number; entries: Entry[] }
type Cache = {
  session: string
  scopeId: string
  key: Uint8Array
  entries: Map<string, string>
  pending: Entry[]
  stale: number[]
  sequence: number
  storage?: Storage
  writeTask?: ReturnType<typeof setTimeout>
}

let active: Cache | undefined

function stopWrites() {
  clearTimeout(active?.writeTask)
  active = undefined
}

export function clearBrowserSessionStorage() {
  stopWrites()
  try { sessionStorage.clear() } catch { /* Browser storage can be disabled. */ }
}

export function prepareImageFileIds(deviceId: string, scopeId: string, key: Uint8Array) {
  const session = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([deviceId, scopeId, bytesToHex(key)]))))
  if (active?.session === session) {
    active.key = key
    return
  }
  stopWrites()
  const cache: Cache = { session, scopeId, key, entries: new Map(), pending: [], stale: [], sequence: 0 }
  active = cache

  const batches: Batch[] = []
  const prefix = `c.${scopeId}.`
  try {
    const storage = sessionStorage
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      const raw = storage.getItem(storageKey(slot))
      if (raw === null) continue
      try {
        const batch = JSON.parse(raw) as Batch
        if (batch?.session === session && Number.isSafeInteger(batch.sequence) && batch.sequence % SLOT_COUNT === slot
          && Array.isArray(batch.entries) && batch.entries.length === BATCH_SIZE
          && batch.entries.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string'
            && typeof entry[1] === 'string' && entry[1].startsWith(prefix))) {
          batches.push(batch)
          continue
        }
      } catch { /* Invalid cache entries are disposable. */ }
      cache.stale.push(slot)
    }
    cache.storage = storage
  } catch { /* The in-memory cache also works without browser storage. */ }

  for (const batch of batches.sort((a, b) => a.sequence - b.sequence)) {
    for (const [id, fileId] of batch.entries) {
      cache.entries.delete(id)
      cache.entries.set(id, fileId)
    }
    cache.sequence = batch.sequence + 1
  }
  scheduleWrite(cache)
}

function scheduleWrite(cache: Cache) {
  const storage = cache.storage
  if (!storage || cache.writeTask !== undefined || (!cache.stale.length && cache.pending.length < BATCH_SIZE)) return
  cache.writeTask = setTimeout(() => {
    cache.writeTask = undefined
    try {
      for (const slot of cache.stale.splice(0)) storage.removeItem(storageKey(slot))
      if (cache.pending.length >= BATCH_SIZE) {
        const batch: Batch = { session: cache.session, sequence: cache.sequence, entries: cache.pending.splice(0, BATCH_SIZE) }
        storage.setItem(storageKey(batch.sequence % SLOT_COUNT), JSON.stringify(batch))
        cache.sequence++
      }
    } catch {
      cache.storage = undefined
      cache.pending.length = 0
    }
    scheduleWrite(cache)
  }, 0)
}

export function getCachedImageFileId(key: Uint8Array, mediaId: string): string | undefined {
  const cache = active
  if (cache?.key !== key) return
  const cached = cache.entries.get(mediaId)
  if (cached !== undefined) return cached
  const fileId = resourceId(key, { mode: 'c', id: cache.scopeId }, { type: 'MEDIA', id: mediaId })
  cache.entries.set(mediaId, fileId)
  if (cache.entries.size > LIMIT) cache.entries.delete(cache.entries.keys().next().value!)
  if (cache.storage) {
    cache.pending.push([mediaId, fileId])
    scheduleWrite(cache)
  }
  return fileId
}
