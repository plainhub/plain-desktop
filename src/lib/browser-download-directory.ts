import { shallowRef } from 'vue'

import { promoteDirectory, recentDirectoryLimit } from './recent-directories'

interface DownloadDirectory extends FileSystemDirectoryHandle {
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}

type DirectoryPicker = (options: { mode: 'readwrite' }) => Promise<DownloadDirectory>
const browser = globalThis as typeof globalThis & { showDirectoryPicker?: DirectoryPicker }
export const canPickDownloadDirectory = browser.isSecureContext && typeof browser.showDirectoryPicker === 'function'
export const browserDirectories = shallowRef<DownloadDirectory[]>([])
let restored: Promise<void> | undefined

function storeDirectories(directories?: DownloadDirectory[]): Promise<DownloadDirectory[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('plainapp-downloads', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('directories')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('directories', directories ? 'readwrite' : 'readonly')
      const store = tx.objectStore('directories')
      const request = directories ? store.put(directories, 'favorites') : store.get('favorites')
      tx.oncomplete = () => {
        db.close()
        resolve(directories ?? request.result ?? [])
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

export function restoreDownloadDirectory(): Promise<void> {
  return restored ??= storeDirectories().then(directories => { browserDirectories.value = directories.slice(0, recentDirectoryLimit) })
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

export async function selectBrowserDirectory(directory: DownloadDirectory) {
  await restoreDownloadDirectory()
  const recent = browserDirectories.value
  const matches = await Promise.all(recent.map(saved => saved.isSameEntry(directory)))
  const directories = promoteDirectory(recent, directory, matches.indexOf(true))
  await storeDirectories(directories)
  browserDirectories.value = directories
}

let pendingDownload = Promise.resolve()

export async function writeBrowserDownload(url: string, filename: string): Promise<boolean> {
  await restoreDownloadDirectory()
  const directory = browserDirectories.value[0]
  if (!directory) return false
  if (await directory.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Download directory access denied')
  const write = pendingDownload.then(async () => {
    const response = await fetch(url)
    if (!response.ok || !response.body) throw new Error('Download failed')
    const name = filename.replace(/[\\/]/g, '_')
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ''
    for (let index = 0; ; index++) {
      const candidate = index ? `${stem} (${index})${extension}` : name
      try {
        await directory.getFileHandle(candidate)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'TypeMismatchError') continue
        if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
        const handle = await directory.getFileHandle(candidate, { create: true })
        await response.body.pipeTo(await handle.createWritable())
        return
      }
    }
  })
  pendingDownload = write.catch(() => {})
  await write
  return true
}
