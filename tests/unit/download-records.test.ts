import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { DownloadBatch } from '@/lib/transfer-progress'

const state = vi.hoisted(() => ({ logoutOk: true, clear: vi.fn(), preferences: vi.fn(), reload: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: async () => state.logoutOk ? { data: { logout: true } } : { errors: [{ message: 'no' }] }, GqlError: class extends Error {} }))
vi.mock('@/lib/device/current', () => ({ clearCurrentSession: state.clear }))
vi.mock('@/lib/prefs/browser', () => ({ clearForLogout: state.preferences }))

function installIndexedDb(data: Map<string, unknown>) {
  vi.stubGlobal('indexedDB', {
    open() {
      const request: any = {}
      queueMicrotask(() => {
        request.result = {
          createObjectStore() {},
          close() {},
          transaction() {
            const tx: any = {
              objectStore() {
                return {
                  get(key: string) {
                    const req: any = {}
                    queueMicrotask(() => { req.result = data.get(key); queueMicrotask(() => tx.oncomplete?.()) })
                    return req
                  },
                  put(value: unknown, key: string) {
                    data.set(key, structuredClone(value))
                    queueMicrotask(() => tx.oncomplete?.())
                    return {}
                  },
                  delete(key: string) {
                    data.delete(key)
                    queueMicrotask(() => tx.oncomplete?.())
                    return {}
                  },
                }
              },
            }
            return tx
          },
        }
        request.onsuccess?.()
      })
      return request
    },
  })
}

function route(clientId: string) {
  vi.stubGlobal('window', { location: { pathname: '/' + clientId + '/files', reload: state.reload } })
}

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'

function finished(id: string, time: number): DownloadBatch {
  return {
    id, kind: 'browser', directory: 'github', label: 'files', name: id + '.zip', controls: new Set(), paused: false,
    totalFiles: 1, totalBytes: 10, bytes: 10, done: 1, active: new Map(), failedItems: [], createdAt: time, updatedAt: time,
  }
}

async function settle() {
  for (let i = 0; i < 10; i++) { await nextTick(); await new Promise(resolve => setTimeout(resolve, 0)) }
}

let data: Map<string, unknown>
beforeEach(() => {
  vi.resetModules()
  data = new Map([['favorites', [{ name: 'github' }]]])
  installIndexedDb(data)
  route(A)
})
afterEach(() => vi.unstubAllGlobals())

async function load() {
  const records = await import('@/lib/download-records')
  const progress = await import('@/lib/transfer-progress')
  await records.restoreDownloadRecords()
  return { records, batches: progress.downloadBatches }
}

it('persists completed download records per clientId and restores them after a reload', async () => {
  let { batches } = await load()
  batches.set('a1', finished('a1', 10))
  batches.set('running', { ...finished('running', 11), done: 0 })
  await settle()
  expect((data.get('records:' + A) as any[]).map(r => r.id)).toEqual(['a1'])
  expect(JSON.stringify(data.get('records:' + A))).not.toContain('controls')

  route(B)
  vi.resetModules()
  installIndexedDb(data)
  ;({ batches } = await load())
  expect([...batches.keys()]).toEqual([])
  batches.set('b1', finished('b1', 12))
  await settle()
  expect((data.get('records:' + B) as any[]).map(r => r.id)).toEqual(['b1'])

  route(A)
  vi.resetModules()
  installIndexedDb(data)
  ;({ batches } = await load())
  expect([...batches.keys()]).toEqual(['a1'])
  const restored = batches.get('a1')!
  expect(restored.done).toBe(restored.totalFiles)
  expect(restored.updatedAt).toBe(10)
  expect(restored.active.size).toBe(0)
})

it('removes dismissed and cleared records from IndexedDB for the current clientId only', async () => {
  data.set('records:' + B, [{ ...finished('b1', 5), done: undefined, totalFiles: 1 }])
  let { batches } = await load()
  batches.set('a1', finished('a1', 10))
  batches.set('a2', finished('a2', 11))
  await settle()
  expect((data.get('records:' + A) as any[]).map(r => r.id)).toEqual(['a2', 'a1'])
  batches.delete('a2')
  await settle()
  expect((data.get('records:' + A) as any[]).map(r => r.id)).toEqual(['a1'])
  batches.clear()
  await settle()
  expect(data.get('records:' + A)).toEqual([])
  expect(data.has('records:' + B)).toBe(true)
})

it('clears only the logged out clientId records and the Web download folders on logout', async () => {
  data.set('records:' + B, [{ id: 'b1', totalFiles: 1 }])
  const { batches } = await load()
  batches.set('a1', finished('a1', 10))
  await settle()
  const { useBrowserLogout } = await import('@/composables/useBrowserLogout')
  vi.stubGlobal('sessionStorage', { clear: vi.fn() })
  await useBrowserLogout()()
  expect(data.has('records:' + A)).toBe(false)
  expect(data.has('records:' + B)).toBe(true)
  expect(data.get('favorites')).toEqual([])
  expect(state.reload).toHaveBeenCalled()
})

it('writes history only when completed batches change', async () => {
  const { batches } = await load()
  const put = vi.spyOn(data, 'set')
  batches.set('active', { ...finished('active', 1), done: 0, bytes: 0 })
  const active = batches.get('active')!
  await settle()
  for (const bytes of [2, 5, 10]) {
    active.bytes = bytes
    await nextTick()
  }
  await settle()
  expect(put).not.toHaveBeenCalled()
  active.done = 1
  await settle()
  expect(put).toHaveBeenCalledTimes(1)
  batches.delete('active')
  await settle()
  expect(put).toHaveBeenCalledTimes(2)
})
