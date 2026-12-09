import { clear as browserClear, get as browserGet, set as browserSet } from '@/lib/prefs/browser'
import { readNativeDeviceIdentity } from './native-settings'
import { generateClientId } from './client-identity.generated'
import { deviceRouteId } from './route'

let desktopClientId = ''

export function ensureBrowserClientId(): boolean {
  const clientId = browserGet('client_id', '')
  if (clientId.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId)) return true
  browserClear()
  browserSet('client_id', generateClientId())
  return false
}

export async function preloadClientIdentity(): Promise<void> {
  const identity = await readNativeDeviceIdentity()
  desktopClientId = identity.clientId
}

export function getDesktopClientId(): string {
  return __IS_TAURI__ ? desktopClientId : browserGet('client_id', '')
}

export function getRemoteClientId(): string {
  const id = deviceRouteId()
  return __IS_TAURI__ && id === desktopClientId ? '' : id
}

export function getActiveClientId(): string {
  return getRemoteClientId() || getDesktopClientId()
}
