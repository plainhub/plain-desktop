import { isMacPlatform } from '@/lib/platform'
import { installMacFocusRing } from '@/lib/mac-focus-ring'
import { watchDeviceRoute } from '@/lib/device/usb-route'
import { isLocalMode } from '@/lib/device/local-mode'
import { createApp } from 'vue'
import App from '@/App.vue'
import router from '@/plugins/router'
import i18n, { loadLocaleMessages, syncLocaleFromPrefs } from '@/plugins/i18n'
import { setLocale as setTimeagoLocale } from '@/lib/timeago'
import '@/styles/main.scss'
import { createPinia } from 'pinia'
import VueClickAway from '@/plugins/clickaway'
import VueTooltip from '@/plugins/tooltip'
import VueRipple from '@/plugins/ripple'
import { getIsPhone, getIsTablet } from '@/hooks/device'
import { setLocalServerPort, setUrlToken, setLocalServerHttpsPort } from '@/lib/api/api'
import { preload as preloadPrefs } from '@/lib/prefs/core'
import { ensureBrowserClientId, getDesktopClientId, preloadClientIdentity } from '@/lib/device/client-id'
import { preloadLoginPeers } from '@/lib/device/login-peers'
import { applyMenuLabels } from '@/lib/app-menu'
import { preventUnhandledFileDrop } from '@/lib/file-drop'
import { readLocalServer } from '@/lib/api/local-server'

export async function bootstrapFullApp(): Promise<void> {
  if (!__IS_TAURI__) {
    ensureBrowserClientId()
  }
  if (__IS_TAURI__) {
    document.documentElement.classList.add('tauri')
    if (isMacPlatform()) installMacFocusRing()
    watchDeviceRoute()
    preventUnhandledFileDrop()
    await preloadClientIdentity()
    if (!getDesktopClientId()) throw new Error('Missing core client identity')
    const [server] = await Promise.all([readLocalServer(), preloadLoginPeers()])
    setLocalServerPort(server.httpPort)
    setLocalServerHttpsPort(server.httpsPort)
    setUrlToken(server.urlToken)
    if (isLocalMode()) await preloadPrefs()
  }

  const locale = syncLocaleFromPrefs()
  await Promise.all([loadLocaleMessages(locale), setTimeagoLocale(locale)])

  if (__IS_TAURI__) {
    applyMenuLabels()
  }

  createApp(App).use(VueClickAway).use(VueTooltip).use(VueRipple).use(createPinia()).use(router).use(i18n).provide('isPhone', getIsPhone()).provide('isTablet', getIsTablet()).mount('#app')

  // Pre-warm the media preview window 2s after the main window finishes
  // mounting. The delay keeps the cold-start critical path snappy and
  // moves the cost (creating a hidden webview, loading the SPA once
  // inside it) out of the user's first click.
  if (__IS_TAURI__) {
    setTimeout(() => {
      import('@/lib/api/native-invoke').then(({ invoke }) => {
        invoke('media_preview_init').catch((e) => {
          console.warn('media_preview_init failed', e)
        })
      })
    }, 2000)
  }
}
