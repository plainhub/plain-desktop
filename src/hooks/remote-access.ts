import { HttpErrorCode } from '@/lib/api/http-error-code'
import { isLocalMode } from '@/lib/device/local-mode'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import * as prefs from '@/lib/prefs/core'
import toast from '@/components/toaster'

export function useRemoteAccess(onError: (message: string) => void = message => toast(message, 'error')) {
  const { t } = useI18n()
  const saving = ref(false)
  async function save(value: boolean) {
    if (!isLocalMode()) return
    saving.value = true
    try {
      await prefs.set('remote_access', value)
    } catch (error) {
      onError(t(error instanceof Error ? error.message : HttpErrorCode.NetworkError))
    } finally {
      saving.value = false
    }
  }
  return {
    enabled: computed(() => prefs.get('remote_access', true)),
    hostname: computed(() => prefs.get('mdns_hostname', '')),
    saving,
    save,
  }
}
