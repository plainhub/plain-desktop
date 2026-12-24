import { invoke } from '@/lib/api/native-invoke'
import type { ISource } from '@/components/lightbox/types'
import { deviceRoutePath } from '@/lib/device/route'
import { isNativeResourceUrl, nativeResourceReference } from '@/hooks/native-resource-url'

/**
 * Open a new app window at the given router path (e.g. "/messages").
 * If a window at that exact path is already open, it receives focus instead.
 * No-op outside Tauri.
 *
 * Pass a device ID to open on that device, or an empty ID to open locally.
 */
export async function openWindow(path: string, cid?: string): Promise<void> {
  if (!__IS_TAURI__) return
  await invoke('open_window', { path: deviceRoutePath(path, cid) })
}

/**
 * Open the About window. If it is already open, it receives focus instead.
 * No-op outside Tauri.
 */
export async function openAboutWindow(update = false): Promise<void> {
  if (!__IS_TAURI__) return
  await invoke('open_about_window', { update })
}

/**
 * Update the display name shown for this window in the macOS dock right-click menu.
 * Should be called whenever the active device session changes.
 * No-op outside Tauri or on non-macOS platforms.
 */
export async function setWindowDeviceName(name: string): Promise<void> {
  if (!__IS_TAURI__) return
  await invoke('set_window_device_name', { name })
}

export async function openMediaInWindow(source: ISource): Promise<void> {
  if (!__IS_TAURI__) return
  const reference = isNativeResourceUrl(source.src) ? nativeResourceReference(source.src) : undefined
  const peerId = reference ? (reference.target.kind === 'PEER' ? reference.target.peerId : '') : undefined
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries({
    src: reference ? '' : source.src,
    path: reference?.path ?? source.path,
    name: source.name,
    size: source.size,
    durationMs: source.durationMs,
    fileId: source.fileId,
    ext: source.extension,
    thumbnail: source.thumbnail && !isNativeResourceUrl(source.thumbnail) ? source.thumbnail : '',
    origin: source.viewOriginImage ? '1' : '',
    imageOrigin: source.imageOrigin,
  })) {
    if (value) query.set(key, String(value))
  }
  await invoke('media_preview_activate', { path: deviceRoutePath(`/media-preview?${query}`, peerId) })
}

export async function openImageEditor(source: Pick<ISource, 'src' | 'path' | 'name'>): Promise<void> {
  const query = new URLSearchParams({ name: source.name || '' })
  if (isNativeResourceUrl(source.src)) {
    const reference = nativeResourceReference(source.src)
    query.set('reference', reference.path)
    await openWindow(`/image-editor/new?${query}`, reference.target.kind === 'PEER' ? reference.target.peerId : '')
  } else {
    query.set('src', source.src)
    window.open(deviceRoutePath(`/image-editor/new?${query}`), '_blank')
  }
}
