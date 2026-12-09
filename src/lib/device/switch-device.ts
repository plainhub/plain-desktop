import { deviceRoutePath } from './route'

export function switchDevice(id: string) {
  const page = __IS_TAURI__ ? '/' : window.location.pathname + window.location.search + window.location.hash
  window.location.href = deviceRoutePath(page, id)
}
