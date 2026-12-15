import { ref, watch } from 'vue'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { setPrefGQL } from '@/lib/api/mutation'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { isLocalMode } from '@/lib/device/local-mode'
import { preferencesQuery } from '@/lib/prefs/core'

const KEY = 'api_permissions'
const CLIPBOARD = 'CLIPBOARD'

export function useClipboardMasterSwitch(visible: () => boolean) {
  const enabled = ref<boolean>()
  const saving = ref(false)
  const readFailed = ref(false)
  let confirmed: boolean | undefined
  let sequence = 0
  let refresh: (() => Promise<void>) | undefined

  watch(visible, (shown, _, cleanup) => {
    if (!shown || !isLocalMode()) return
    const request = bindGraphqlClient()
    const load = async () => {
      if (saving.value) return
      const reading = ++sequence
      readFailed.value = false
      try {
        const result = await request<{ prefs: Record<string, unknown> }>(preferencesQuery, { keys: [KEY] })
        if (reading !== sequence) return
        const prefs = result.data?.prefs
        if (result.errors?.length || !prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
          throw new Error('Clipboard permissions could not be read')
        }
        const permissions = Object.hasOwn(prefs, KEY) ? prefs[KEY] : []
        if (!Array.isArray(permissions)) throw new Error('Invalid clipboard permissions')
        confirmed = enabled.value = permissions.includes(CLIPBOARD)
      } catch {
        if (reading !== sequence) return
        confirmed = enabled.value = undefined
        readFailed.value = true
      }
    }
    refresh = load
    const stop = graphqlSubscriptions.subscribe('prefsChanged', load)
    cleanup(() => { ++sequence; refresh = undefined; stop() })
    void load()
  }, { immediate: true })

  async function setEnabled(checked: boolean) {
    if (!visible() || !isLocalMode() || enabled.value === undefined || enabled.value === checked) return
    enabled.value = checked
    if (saving.value) return

    ++sequence
    saving.value = true
    try {
      const request = bindGraphqlClient()
      while (enabled.value !== confirmed) {
        const desired = enabled.value
        if (desired === undefined) break
        const result = await request<{ setPref: boolean }>(setPrefGQL, { key: KEY, value: { [CLIPBOARD]: desired } })
        if (result.errors?.length || !result.data?.setPref) throw new Error('Clipboard permission write refused')
        confirmed = desired
      }
    } catch (error) {
      enabled.value = confirmed
      throw error
    } finally {
      saving.value = false
    }
    await refresh?.()
  }

  function retry() {
    return refresh?.()
  }

  return { enabled, saving, readFailed, setEnabled, retry }
}
