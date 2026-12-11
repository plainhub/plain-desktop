import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { resourceId, resourcePrefix, type ResourceScope } from './resource-link'

const LIMIT = 4000
const BATCH_SIZE = 100
const INDEX_KEY = 'image-file-ids:index'

type Entry = [mediaId: string, fileId: string]
type Index = { session: string; ids: string[] }
type Cache = {
  session: string
  scope: ResourceScope
  prefix: string
  key: Uint8Array
  entries: Map<string, string | null>
  pending: Entry[]
  storedIds: Set<string>
  stale: string[]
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

function readIndex(storage: Storage): Index | undefined {
  try {
    const raw = storage.getItem(INDEX_KEY)
    if (raw === null) return
    const index = JSON.parse(raw) as Index | null
    if (typeof index?.session === 'string' && Array.isArray(index.ids)
      && index.ids.length <= LIMIT && index.ids.every(id => typeof id === 'string' && id !== INDEX_KEY)) return index
  } catch { /* Invalid cache metadata is disposable. */ }
}

export function prepareImageFileIds(deviceId: string, scopeId: string, key: Uint8Array) {
  const session = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([deviceId, scopeId, bytesToHex(key)]))))
  if (active?.session === session) {
    active.key = key
    return
  }
  stopWrites()
  const scope: ResourceScope = { mode: 'c', id: scopeId }
  const cache: Cache = {
    session, scope, prefix: resourcePrefix(scope), key,
    entries: new Map(), pending: [], storedIds: new Set(), stale: [],
  }
  active = cache

  try {
    const storage = sessionStorage
    const index = readIndex(storage)
    if (index?.session === session) {
      for (const id of index.ids) {
        cache.entries.set(id, null)
        cache.storedIds.add(id)
      }
    } else if (index) {
      cache.stale.push(...index.ids, INDEX_KEY)
    } else {
      for (let i = 0; i < storage.length; i++) {
        const id = storage.key(i)
        if (id && /^image-file-ids:\d+$/.test(id)) cache.stale.push(id)
      }
    }
    cache.storage = storage
  } catch { /* The in-memory cache also works without browser storage. */ }
  scheduleWrite(cache)
}

function scheduleWrite(cache: Cache) {
  const storage = cache.storage
  if (!storage || cache.writeTask !== undefined || (!cache.stale.length && cache.pending.length < BATCH_SIZE)) return
  cache.writeTask = setTimeout(() => {
    cache.writeTask = undefined
    try {
      for (const id of cache.stale.splice(0)) storage.removeItem(id)
      if (cache.pending.length >= BATCH_SIZE) {
        const batch = cache.pending.splice(0, BATCH_SIZE).filter(([id, fileId]) => cache.entries.get(id) === fileId)
        for (const [id] of batch) {
          cache.storedIds.delete(id)
          cache.storedIds.add(id)
        }
        while (cache.storedIds.size > LIMIT) {
          const oldest = cache.storedIds.values().next().value!
          storage.removeItem(oldest)
          cache.storedIds.delete(oldest)
        }
        if (batch.length) {
          storage.setItem(INDEX_KEY, JSON.stringify({ session: cache.session, ids: [...cache.storedIds] }))
          for (const [id, fileId] of batch) storage.setItem(id, fileId.slice(cache.prefix.length))
        }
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
  if (typeof cached === 'string') return cached
  if (cached === null) {
    const payload = cache.storage?.getItem(mediaId)
    if (payload && /^[\w-]+$/.test(payload)) {
      const fileId = cache.prefix + payload
      cache.entries.set(mediaId, fileId)
      return fileId
    }
    cache.entries.delete(mediaId)
  }
  const fileId = resourceId(key, cache.scope, { type: 'MEDIA', id: mediaId })
  cache.entries.set(mediaId, fileId)
  if (cache.entries.size > LIMIT) cache.entries.delete(cache.entries.keys().next().value!)
  if (cache.storage && cache.pending.push([mediaId, fileId]) === BATCH_SIZE) scheduleWrite(cache)
  return fileId
}
