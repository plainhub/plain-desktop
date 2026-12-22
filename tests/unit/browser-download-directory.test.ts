import { afterEach, beforeEach, expect, it, vi } from 'vitest'

interface FakeHandle {
  name: string
  permission: PermissionState
  files: Map<string, Uint8Array>
  removed: string[]
  isSameEntry: (other: FakeHandle) => Promise<boolean>
  requestPermission: () => Promise<PermissionState>
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array>> }>
  removeEntry: (name: string) => Promise<void>
}

function makeHandle(name: string, permission: PermissionState = 'granted'): FakeHandle {
  const files = new Map<string, Uint8Array>()
  const removed: string[] = []
  const handle: FakeHandle = {
    name,
    permission,
    files,
    removed,
    async isSameEntry(other) { return other === handle || other.name === handle.name },
    async requestPermission() { return handle.permission },
    async getFileHandle(fileName, options) {
      if (!options?.create) {
        if (!files.has(fileName)) throw new DOMException('Missing', 'NotFoundError')
        return { createWritable: async () => new WritableStream() }
      }
      const chunks: Uint8Array[] = []
      return {
        async createWritable() {
          return new WritableStream<Uint8Array>({
            write(chunk) { chunks.push(new Uint8Array(chunk)) },
            close() {
              const total = chunks.reduce((sum, part) => sum + part.byteLength, 0)
              const merged = new Uint8Array(total)
              let offset = 0
              for (const part of chunks) { merged.set(part, offset); offset += part.byteLength }
              files.set(fileName, merged)
            },
          })
        },
      }
    },
    async removeEntry(fileName) {
      removed.push(fileName)
      files.delete(fileName)
    },
  }
  return handle
}

function installFakeIndexedDb(initial?: unknown[]) {
  const records = new Map<string, unknown>([['favorites', initial]])
  const idb = {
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
                  get(key = 'favorites') {
                    const req: any = { result: records.get(key) }
                    queueMicrotask(() => tx.oncomplete?.())
                    return req
                  },
                  put(value: unknown, key = 'favorites') {
                    records.set(key, value)
                    const req: any = {}
                    queueMicrotask(() => tx.oncomplete?.())
                    return req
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
  }
  vi.stubGlobal('indexedDB', idb)
  return { readStored: () => records.get('favorites'), readDefault: () => records.get('useDefault') }
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('showDirectoryPicker', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('restores legacy bare handles and labeled entries, persists custom labels, and preserves labels on re-select', async () => {
  const legacyHandle = makeHandle('github')
  const labeledHandle = makeHandle('Downloads')
  const db = installFakeIndexedDb([legacyHandle, { handle: labeledHandle, label: '~/Downloads' }])
  const mod = await import('@/lib/browser-download-directory')

  await mod.restoreDownloadDirectory(true)
  expect(mod.browserDirectories.value).toHaveLength(2)
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[0])).toBe('github')
  expect(mod.formatBrowserDownloadDirectoryTitle(mod.browserDirectories.value[0])).toBe('github')
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[1])).toBe('~/Downloads')
  expect(mod.formatBrowserDownloadDirectoryTitle(mod.browserDirectories.value[1])).toBe('~/Downloads (Downloads)')

  await mod.setBrowserDownloadDirectoryLabel(0, '  ~/Projects/github  ')
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[0])).toBe('~/Projects/github')
  expect(mod.formatBrowserDownloadDirectoryTitle(mod.browserDirectories.value[0])).toBe('~/Projects/github (github)')
  expect((db.readStored() as any[])[0].label).toBe('~/Projects/github')

  await mod.selectBrowserDirectory(labeledHandle as any)
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[0])).toBe('~/Downloads')
  await mod.selectBrowserDirectory(legacyHandle as any)
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[0])).toBe('~/Projects/github')

  await mod.setBrowserDownloadDirectoryLabel(0, '   ')
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[0])).toBe('github')
  expect(mod.browserDirectories.value[0].label).toBeUndefined()
})

it('streams bytes with progress, avoids filename collisions, and cleans up partial files on abort', async () => {
  installFakeIndexedDb([])
  const handle = makeHandle('github')
  handle.files.set('report.txt', new Uint8Array([1]))
  const mod = await import('@/lib/browser-download-directory')

  const progress: Array<{ bytes: number; total: number }> = []
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([10, 20, 30]))
      controller.enqueue(new Uint8Array([40, 50]))
      controller.close()
    },
  }), { headers: { 'content-length': '5' } })))

  const written = await mod.writeFileToBrowserDirectory(handle as any, 'https://fixture.invalid/report.txt', 'report.txt', {
    onProgress: p => progress.push({ ...p }),
  })
  expect(written).toBe(5)
  expect(handle.files.get('report (1).txt')).toEqual(new Uint8Array([10, 20, 30, 40, 50]))
  expect(progress).toEqual([
    { bytes: 0, total: 5 },
    { bytes: 3, total: 5 },
    { bytes: 5, total: 5 },
    { bytes: 5, total: 5 },
  ])

  await mod.writeFileToBrowserDirectory(handle as any, new Blob(['generated']), 'report.txt')
  expect(handle.files.get('report (2).txt')).toEqual(new TextEncoder().encode('generated'))
  expect(fetch).toHaveBeenCalledTimes(1)

  const controller = new AbortController()
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => new Response(new ReadableStream<Uint8Array>({
    start(stream) {
      stream.enqueue(new Uint8Array([1, 2]))
      init?.signal?.addEventListener('abort', () => stream.error(new DOMException('Aborted', 'AbortError')))
    },
  }), { headers: { 'content-length': '10' } })))

  await expect(mod.writeFileToBrowserDirectory(handle as any, 'https://fixture.invalid/big.bin', 'big.bin', {
    signal: controller.signal,
    onProgress: p => { if (p.bytes > 0) controller.abort() },
  })).rejects.toThrow()
  expect(handle.removed).toContain('big.bin')
})

it('switches back to browser default without losing saved folders and persists across reloads', async () => {
  const github = makeHandle('github')
  const photos = makeHandle('photos')
  const db = installFakeIndexedDb([github, { handle: photos, label: '~/Pictures' }])
  let mod = await import('@/lib/browser-download-directory')

  expect((await mod.getActiveBrowserDownloadDirectory())?.handle.name).toBe('github')
  await mod.selectBrowserDefaultDirectory()
  expect(mod.browserDownloadUseDefault.value).toBe(true)
  expect(mod.browserDirectories.value.map(entry => entry.handle.name)).toEqual(['github', 'photos'])
  expect(await mod.getActiveBrowserDownloadDirectory()).toBeNull()
  expect(await mod.authorizeBrowserDownloadDirectory()).toBeNull()
  expect(db.readDefault()).toBe(true)
  expect((db.readStored() as any[]).map((entry: any) => (entry.handle ?? entry).name)).toEqual(['github', 'photos'])

  // Editing a note keeps browser default active.
  await mod.setBrowserDownloadDirectoryLabel(1, 'Photos')
  expect(mod.browserDownloadUseDefault.value).toBe(true)
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[1])).toBe('Photos')

  vi.resetModules()
  mod = await import('@/lib/browser-download-directory')
  await mod.restoreDownloadDirectory()
  expect(mod.browserDownloadUseDefault.value).toBe(true)
  expect(await mod.getActiveBrowserDownloadDirectory()).toBeNull()
  expect(mod.browserDirectories.value).toHaveLength(2)

  // Re-selecting a saved folder turns browser default off again.
  await mod.selectBrowserDirectory(mod.browserDirectories.value[1])
  expect(mod.browserDownloadUseDefault.value).toBe(false)
  expect(db.readDefault()).toBe(false)
  expect((await mod.getActiveBrowserDownloadDirectory())?.handle.name).toBe('photos')
  expect(mod.formatBrowserDownloadDirectory(mod.browserDirectories.value[0])).toBe('Photos')

  // Picking a new folder also turns it off.
  await mod.selectBrowserDefaultDirectory()
  const docs = makeHandle('docs')
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () => docs))
  expect(await mod.pickBrowserDownloadDirectory()).toBe(true)
  expect(mod.browserDownloadUseDefault.value).toBe(false)
  expect((await mod.getActiveBrowserDownloadDirectory())?.handle.name).toBe('docs')
  expect(mod.browserDirectories.value.map(entry => entry.handle.name)).toEqual(['docs', 'photos', 'github'])
})
