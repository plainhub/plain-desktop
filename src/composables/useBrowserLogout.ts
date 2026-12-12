import { showActionError } from '@/hooks/show-action-error'
import { clearBrowserSessionStorage } from '@/lib/api/media-file-ids'
import { initMutation, logoutGQL, runMutation } from '@/lib/api/mutation'
import { clearCurrentSession } from '@/lib/device/current'
import { clearForLogout } from '@/lib/prefs/browser'

export function useBrowserLogout() {
  const { mutate } = initMutation({ document: logoutGQL, origin: true }, showActionError)
  return async () => {
    if (!await runMutation(mutate)) return
    await clearCurrentSession()
    clearBrowserSessionStorage()
    clearForLogout()
    window.location.reload()
  }
}
