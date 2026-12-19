import { showActionError } from '@/hooks/show-action-error'
import { clearBrowserSessionStorage } from '@/lib/api/media-file-ids'
import { initMutation, logoutGQL, runMutation } from '@/lib/api/mutation'
import { clearCurrentSession } from '@/lib/device/current'
import { clearForLogout } from '@/lib/prefs/browser'
import { clearDownloadRecordsForLogout } from '@/lib/download-records'
import { clearBrowserDownloadDirectories } from '@/lib/browser-download-directory'

export function useBrowserLogout() {
  const { mutate } = initMutation({ document: logoutGQL, origin: true }, showActionError)
  return async () => {
    if (!await runMutation(mutate)) return
    await clearCurrentSession()
    clearBrowserSessionStorage()
    await clearDownloadRecordsForLogout()
    // Saved browser download folders are a Web-only, origin-wide preference.
    if (typeof __IS_TAURI__ === 'undefined' || !__IS_TAURI__) await clearBrowserDownloadDirectories()
    clearForLogout()
    window.location.reload()
  }
}
