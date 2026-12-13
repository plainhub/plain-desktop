import { clearBrowserSessionStorage } from '@/lib/api/media-file-ids'
import { deviceRouteId, deviceRoutePath } from './route'

export function switchDevice(id: string) {
  if (id !== deviceRouteId()) clearBrowserSessionStorage()
  const page = __IS_TAURI__ ? '/' : window.location.pathname + window.location.search + window.location.hash
  window.location.href = deviceRoutePath(page, id)
}
