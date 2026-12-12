import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { resourceId, resourcePrefix, type ResourceScope } from './resource-link'

const LIMIT = 4000
const BATCH_SIZE = 50
const SESSION_KEY = 'image-file-ids:session'
const RETIRED_INDEX_KEY = 'image-file-ids:index'

type Entry = [mediaId: string, fileId: string]
type Cache = {
  session: string
  scope: ResourceScope
  prefix: string
  key: Uint8Array
  entries: Map<string, string>
  pending: Entry[]
  readStorage: boolean
  storedIds?: Set<string>
  storage?: Storage
  writeTask?: ReturnType<typeof setTimeout>
}

let active: Cache | undefined

function isMediaId(id: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || id.startsWith('photos:')
}

function stopWrites() {
  clearTimeout(active?.writeTask)
  active = undefined
}

export function clearBrowserSessionStorage() {
  stopWrites()
  try { sessionStorage.clear() } catch { /* Browser storage can be disabled. */ }
}

function readRetiredSession(storage: Storage): string | undefined {
  try {
    const index = storage.getItem(RETIRED_INDEX_KEY)
    if (index) return (JSON.parse(index) as { session?: string } | null)?.session
  } catch { /* Invalid cache metadata is disposable. */ }
}

export function prepareMediaFileIds(deviceId: string, scopeId: string, key: Uint8Array) {
  const session = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([deviceId, scopeId, bytesToHex(key)]))))
  if (active?.session === session) {
    active.key = key
    return
  }
  stopWrites()
  const scope: ResourceScope = { mode: 'c', id: scopeId }
  const cache: Cache = {
    session, scope, prefix: resourcePrefix(scope), key,
    entries: new Map(), pending: [], readStorage: false,
  }
  active = cache

  try {
    const storage = sessionStorage
    const storedSession = storage.getItem(SESSION_KEY)
    cache.storage = storage
    cache.readStorage = (storedSession ?? readRetiredSession(storage)) === session
    if (storage.length && storedSession !== session) scheduleWrite(cache)
  } catch { /* The in-memory cache also works without browser storage. */ }
}

function listStoredIds(storage: Storage, cache: Cache): Set<string> {
  const storedIds = new Set<string>()
  const stale: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const id = storage.key(i)
    if (id === null) continue
    if (isMediaId(id)) {
      if (cache.readStorage) storedIds.add(id)
      else stale.push(id)
    } else if (id === RETIRED_INDEX_KEY || /^image-file-ids:\d+$/.test(id)
      || (id === SESSION_KEY && !cache.readStorage)) {
      stale.push(id)
    }
  }
  if (cache.readStorage && stale.includes(RETIRED_INDEX_KEY)) storage.setItem(SESSION_KEY, cache.session)
  for (const id of stale) storage.removeItem(id)
  return storedIds
}

function scheduleWrite(cache: Cache) {
  const storage = cache.storage
  if (!storage || cache.writeTask !== undefined) return
  cache.writeTask = setTimeout(() => {
    cache.writeTask = undefined
    try {
      const storedIds = cache.storedIds ??= listStoredIds(storage, cache)
      if (cache.pending.length < BATCH_SIZE) return
      const batch = cache.pending.splice(0, BATCH_SIZE).filter(([id, fileId]) => cache.entries.get(id) === fileId)
      for (const [id] of batch) {
        storedIds.delete(id)
        storedIds.add(id)
      }
      while (storedIds.size > LIMIT) {
        const first = storedIds.values().next().value!
        storage.removeItem(first)
        storedIds.delete(first)
      }
      if (batch.length && !cache.readStorage) {
        storage.setItem(SESSION_KEY, cache.session)
        cache.readStorage = true
      }
      for (const [id, fileId] of batch) storage.setItem(id, fileId.slice(cache.prefix.length))
    } catch {
      cache.storage = undefined
      cache.pending.length = 0
    }
    if (cache.pending.length >= BATCH_SIZE) scheduleWrite(cache)
  }, 0)
}

export function getCachedMediaFileId(key: Uint8Array, mediaId: string): string | undefined {
  const cache = active
  if (cache?.key !== key) return
  const cached = cache.entries.get(mediaId)
  if (cached !== undefined) return cached
  const storage = isMediaId(mediaId) ? cache.storage : undefined
  const payload = cache.readStorage ? storage?.getItem(mediaId) : null
  const persisted = payload && /^[\w-]+$/.test(payload) ? cache.prefix + payload : undefined
  const fileId = persisted ?? resourceId(key, cache.scope, { type: 'MEDIA', id: mediaId })
  cache.entries.set(mediaId, fileId)
  if (cache.entries.size > LIMIT) cache.entries.delete(cache.entries.keys().next().value!)
  if (!persisted && storage && cache.pending.push([mediaId, fileId]) === BATCH_SIZE) scheduleWrite(cache)
  return fileId
}
