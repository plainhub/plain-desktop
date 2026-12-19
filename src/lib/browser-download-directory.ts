import { shallowRef } from 'vue'

import { promoteDirectory, recentDirectoryLimit } from './recent-directories'

export interface DownloadDirectory extends FileSystemDirectoryHandle {
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}

export interface BrowserDownloadDirectory {
  handle: DownloadDirectory
  label?: string
}

export interface BrowserWriteProgress {
  bytes: number
  total: number
}

type DirectoryPicker = (options: { mode: 'readwrite' }) => Promise<DownloadDirectory>
const browser = globalThis as typeof globalThis & { showDirectoryPicker?: DirectoryPicker }
export const canPickDownloadDirectory = browser.isSecureContext && typeof browser.showDirectoryPicker === 'function'
export const browserDirectories = shallowRef<BrowserDownloadDirectory[]>([])
export const browserDownloadUseDefault = shallowRef(false)
let restored: Promise<void> | undefined

function normalizeStoredDirectory(entry: unknown): BrowserDownloadDirectory | null {
  if (!entry || typeof entry !== 'object') return null
  if ('handle' in entry && entry.handle && typeof entry.handle === 'object' && 'name' in entry.handle) {
    const handle = entry.handle as DownloadDirectory
    const label = typeof (entry as BrowserDownloadDirectory).label === 'string'
      ? (entry as BrowserDownloadDirectory).label!.trim()
      : ''
    return label ? { handle, label } : { handle }
  }
  if ('name' in entry && typeof (entry as DownloadDirectory).name === 'string') {
    return { handle: entry as DownloadDirectory }
  }
  return null
}

interface StoredDirectories {
  directories: BrowserDownloadDirectory[]
  useDefault: boolean
}

// Saved folders stay in 'favorites' (legacy array format); the "browser default" choice is
// kept under a separate 'useDefault' key so existing entries stay fully compatible.
function storeDirectories(write?: { directories?: BrowserDownloadDirectory[]; useDefault?: boolean }): Promise<StoredDirectories> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('plainapp-downloads', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('directories')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('directories', write ? 'readwrite' : 'readonly')
      const store = tx.objectStore('directories')
      const request = store.get('favorites')
      const defaultRequest = store.get('useDefault')
      if (write?.directories) store.put(write.directories, 'favorites')
      if (write?.useDefault !== undefined) store.put(write.useDefault, 'useDefault')
      tx.oncomplete = () => {
        db.close()
        if (write?.directories) {
          resolve({ directories: write.directories, useDefault: write.useDefault ?? defaultRequest.result === true })
          return
        }
        const raw: unknown[] = Array.isArray(request.result) ? request.result : []
        resolve({
          directories: raw.map(normalizeStoredDirectory).filter((item): item is BrowserDownloadDirectory => item !== null),
          useDefault: write?.useDefault ?? defaultRequest.result === true,
        })
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

async function saveDirectories(directories: BrowserDownloadDirectory[], useDefault?: boolean) {
  await storeDirectories({ directories, useDefault })
  browserDirectories.value = directories
  if (useDefault !== undefined) browserDownloadUseDefault.value = useDefault
}

export function formatBrowserDownloadDirectory(entry: BrowserDownloadDirectory): string {
  const label = entry.label?.trim()
  return label || entry.handle.name
}

export function formatBrowserDownloadDirectoryTitle(entry: BrowserDownloadDirectory): string {
  const label = entry.label?.trim()
  if (!label || label === entry.handle.name) return entry.handle.name
  return label + ' (' + entry.handle.name + ')'
}

/** Web logout: forget the saved browser download folders and the default choice. */
export async function clearBrowserDownloadDirectories(): Promise<void> {
  restored = undefined
  try {
    await storeDirectories({ directories: [], useDefault: false })
  } catch { /* Browser storage can be disabled. */ }
  browserDirectories.value = []
  browserDownloadUseDefault.value = false
}

export function restoreDownloadDirectory(force = false): Promise<void> {
  if (force) restored = undefined
  return restored ??= storeDirectories().then(({ directories, useDefault }) => {
    browserDirectories.value = directories.slice(0, recentDirectoryLimit)
    browserDownloadUseDefault.value = useDefault
  })
}

export async function getActiveBrowserDownloadDirectory(): Promise<BrowserDownloadDirectory | null> {
  if (!canPickDownloadDirectory) return null
  await restoreDownloadDirectory()
  if (browserDownloadUseDefault.value) return null
  return browserDirectories.value[0] ?? null
}

export async function selectBrowserDefaultDirectory() {
  await restoreDownloadDirectory()
  await storeDirectories({ useDefault: true })
  browserDownloadUseDefault.value = true
}

export async function pickBrowserDownloadDirectory() {
  try {
    const directory = await browser.showDirectoryPicker!({ mode: 'readwrite' })
    await selectBrowserDirectory(directory)
    return true
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
    return false
  }
}

export async function selectBrowserDirectory(directory: DownloadDirectory | BrowserDownloadDirectory) {
  await restoreDownloadDirectory()
  const handle = 'handle' in directory ? directory.handle : directory
  const recent = browserDirectories.value
  const matches = await Promise.all(recent.map(saved => saved.handle.isSameEntry(handle)))
  const previousIndex = matches.indexOf(true)
  const existingLabel = previousIndex >= 0 ? recent[previousIndex].label : undefined
  const nextLabel = 'handle' in directory && directory.label !== undefined ? directory.label.trim() : existingLabel
  const entry: BrowserDownloadDirectory = nextLabel ? { handle, label: nextLabel } : { handle }
  const directories = promoteDirectory(recent, entry, previousIndex)
  await saveDirectories(directories, false)
}

export async function setBrowserDownloadDirectoryLabel(index: number, label: string) {
  await restoreDownloadDirectory()
  const recent = browserDirectories.value
  const current = recent[index]
  if (!current) return
  const trimmed = label.trim()
  const updated: BrowserDownloadDirectory = trimmed ? { handle: current.handle, label: trimmed } : { handle: current.handle }
  const directories = recent.map((item, itemIndex) => itemIndex === index ? updated : item)
  await saveDirectories(directories)
}

export async function authorizeBrowserDownloadDirectory(entry?: BrowserDownloadDirectory): Promise<BrowserDownloadDirectory | null> {
  const target = entry ?? await getActiveBrowserDownloadDirectory()
  if (!target) return null
  if (await target.handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
    throw new Error('Download directory access denied')
  }
  return target
}

let pendingDownload = Promise.resolve()

function createAbortError() {
  return new DOMException('Download cancelled', 'AbortError')
}

export async function writeFileToBrowserDirectory(
  directory: DownloadDirectory,
  url: string,
  filename: string,
  options?: { signal?: AbortSignal; onProgress?: (progress: BrowserWriteProgress) => void },
): Promise<number> {
  const signal = options?.signal
  const write = pendingDownload.then(async () => {
    if (signal?.aborted) throw createAbortError()
    const response = await fetch(url, { signal })
    if (!response.ok || !response.body) throw new Error('Download failed')
    const contentLength = Number(response.headers?.get?.('content-length') ?? 0)
    const total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0
    const name = filename.replace(/[\\/]/g, '_')
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ''
    for (let index = 0; ; index++) {
      if (signal?.aborted) throw createAbortError()
      const candidate = index ? stem + ' (' + index + ')' + extension : name
      try {
        await directory.getFileHandle(candidate)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'TypeMismatchError') continue
        if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
        const handle = await directory.getFileHandle(candidate, { create: true })
        const writable = await handle.createWritable()
        let bytes = 0
        options?.onProgress?.({ bytes: 0, total })
        const tracker = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength
            options?.onProgress?.({ bytes, total })
            controller.enqueue(chunk)
          },
        })
        try {
          await response.body.pipeThrough(tracker).pipeTo(writable, { signal })
        } catch (pipeError) {
          if (typeof directory.removeEntry === 'function') {
            await directory.removeEntry(candidate).catch(() => {})
          }
          throw pipeError
        }
        options?.onProgress?.({ bytes, total: total || bytes })
        return bytes
      }
    }
  })
  pendingDownload = write.then(() => {}, () => {})
  return write
}

export async function writeBrowserDownload(url: string, filename: string, onProgress?: (progress: BrowserWriteProgress) => void): Promise<boolean> {
  const entry = await authorizeBrowserDownloadDirectory()
  if (!entry) return false
  await writeFileToBrowserDirectory(entry.handle, url, filename, { onProgress })
  return true
}
