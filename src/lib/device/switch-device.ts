import { invoke } from '@/lib/api/native-invoke'
import { clearBrowserSessionStorage } from '@/lib/api/media-file-ids'
import { deviceRouteId, deviceRoutePath } from './route'

export function switchDevice(id: string) {
  if (__IS_TAURI__) {
    // Keep the current WebView (including its native streams and media IDs) alive.
    return invoke<void>('open_device_window', { deviceId: id })
  }
  if (id !== deviceRouteId()) clearBrowserSessionStorage()
  const page = window.location.pathname + window.location.search + window.location.hash
  window.location.href = deviceRoutePath(page, id)
}
