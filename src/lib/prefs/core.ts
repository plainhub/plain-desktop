import { GqlError } from '@/lib/api/gql-error'
import { isLocalMode } from '@/lib/device/local-mode'
import { shallowReactive } from 'vue'
import { bindGraphqlClient, getGraphqlContextKey, gqlFetch } from '@/lib/api/gql-client'

let cache = shallowReactive(new Map<string, unknown>())
let cacheContext: string | undefined
let writes: Promise<void> = Promise.resolve()

function currentCache(): Map<string, unknown> {
  const context = getGraphqlContextKey()
  if (context !== cacheContext) {
    cache = shallowReactive(new Map())
    cacheContext = context
  }
  return cache
}

export const preferenceKeys = ['locale', 'dark_theme', 'desktop_home_features', 'desktop_rail_features', 'desktop_upload_dirs', 'media_excluded_dirs']

export const hardwareDevicesKey = 'hardware_sharing_devices'

export function snapshotKeys() {
  return isLocalMode() ? [...preferenceKeys, 'clipboard_directions', hardwareDevicesKey, 'remote_access', 'mdns_hostname'] : preferenceKeys
}

export const preferencesQuery = 'query($keys: [String!]!) { prefs(keys: $keys) }'

export async function preload(): Promise<void> {
  await writes
  const result = await gqlFetch<{ prefs: Record<string, unknown> }>(preferencesQuery, { keys: snapshotKeys() }, { fresh: true })
  if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
  const snapshot = result.data.prefs
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new Error('Invalid preference snapshot')
  }
  applySnapshot(snapshot)
}

export function get<T>(key: string, fallback: T): T {
  const values = currentCache()
  return values.has(key) ? (values.get(key) as T) : fallback
}

export function set(key: string, value: unknown, destination?: ReturnType<typeof bindGraphqlClient>): Promise<void> {
  const context = getGraphqlContextKey()
  const request = destination ?? bindGraphqlClient()
  const current = writes.then(async () => {
    const result = await request<{ result: boolean }>(
      'mutation($key: String!, $value: JSON!) { result: setPref(key: $key, value: $value) }',
      { key, value },
    )
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    if (!result.data.result) throw new Error('Preference write refused')
    if (!destination && context === getGraphqlContextKey()) currentCache().set(key, value)
  })
  writes = current.catch((error) => { console.error('Unable to save preferences', error) })
  return current
}

export function applySnapshot(snapshot: Record<string, unknown>): void {
  const values = currentCache()
  values.clear()
  applyValues(snapshot)
}

export function applyValues(snapshot: Record<string, unknown>): void {
  const values = currentCache()
  for (const [key, value] of Object.entries(snapshot)) values.set(key, value)
}
