import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { resourceId, resourcePrefix, type ResourceScope } from './resource-link'

const LIMIT = 4000
const BATCH_SIZE = 50
const STORAGE_PREFIX = 'media-file-ids:'

type Cache = {
  storagePrefix: string
  scope: ResourceScope
  key: Uint8Array
  entries: Map<string, string>
  pending: Map<string, string>
  storage?: Storage
  storedKeys?: Set<string>
  writeTask?: ReturnType<typeof setTimeout>
}

let active: Cache | undefined

export function clearBrowserSessionStorage() {
  clearTimeout(active?.writeTask)
  active = undefined
  try { sessionStorage.clear() } catch { /* Browser storage can be disabled. */ }
}

export function prepareMediaFileIds(deviceId: string, scopeId: string, key: Uint8Array) {
  const session = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([deviceId, scopeId, bytesToHex(key)]))))
  const storagePrefix = STORAGE_PREFIX + session + ':'
  if (active?.storagePrefix === storagePrefix) {
    active.key = key
    return
  }
  clearTimeout(active?.writeTask)
  active = { storagePrefix, scope: { mode: 'c', id: scopeId }, key, entries: new Map(), pending: new Map() }
  try { active.storage = sessionStorage } catch { /* In-memory reuse still works. */ }
}

function listStoredKeys(storage: Storage) {
  const keys = new Set<string>()
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key?.startsWith(STORAGE_PREFIX)) keys.add(key)
  }
  return keys
}

function disableStorage(cache: Cache) {
  clearTimeout(cache.writeTask)
  cache.writeTask = undefined
  cache.storage = undefined
  cache.pending.clear()
}

function scheduleWrite(cache: Cache, storage: Storage) {
  if (cache.writeTask !== undefined) return
  cache.writeTask = setTimeout(() => {
    cache.writeTask = undefined
    try {
      const storedKeys = cache.storedKeys ??= listStoredKeys(storage)
      let remaining = BATCH_SIZE
      for (const [key, fileId] of cache.pending) {
        if (remaining-- === 0) break
        if (!storedKeys.has(key) && storedKeys.size >= LIMIT) {
          const first = storedKeys.values().next().value!
          storage.removeItem(first)
          storedKeys.delete(first)
        }
        storage.setItem(key, fileId)
        storedKeys.add(key)
        cache.pending.delete(key)
      }
    } catch {
      disableStorage(cache)
    }
    if (cache.pending.size) scheduleWrite(cache, storage)
  }, 0)
}

export function getCachedMediaFileId(key: Uint8Array, mediaId: string): string | undefined {
  const cache = active
  if (cache?.key !== key) return
  const cached = cache.entries.get(mediaId)
  if (cached !== undefined) return cached

  const storageKey = cache.storagePrefix + mediaId
  let stored: string | null | undefined
  try { stored = cache.storage?.getItem(storageKey) } catch { disableStorage(cache) }
  const prefix = resourcePrefix(cache.scope)
  const persisted = stored?.startsWith(prefix) && /^[\w-]+$/.test(stored.slice(prefix.length)) ? stored : undefined
  const fileId = persisted ?? resourceId(key, cache.scope, { type: 'MEDIA', id: mediaId })
  cache.entries.set(mediaId, fileId)
  if (cache.entries.size > LIMIT) cache.entries.delete(cache.entries.keys().next().value!)
  if (!persisted && cache.storage) {
    cache.pending.set(storageKey, fileId)
    scheduleWrite(cache, cache.storage)
  }
  return fileId
}
