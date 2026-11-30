export type DesktopNotificationOptions = {
  title: string
  body?: string
  icon?: string
  silent?: boolean
}

export async function showDesktopNotification(options: DesktopNotificationOptions, askPermission = true): Promise<boolean> {
  if (__IS_TAURI__) {
    const { isPermissionGranted, requestPermission } = await import('@/lib/tauri-plugins')
    let granted = await isPermissionGranted()
    if (!granted && askPermission) {
      const permission = await requestPermission()
      granted = permission === 'granted'
    }
    if (!granted) return false

    const { invoke } = await import('@/lib/api/native-invoke')
    if (navigator.platform.toLowerCase().includes('mac')) {
      try {
        await invoke('send_macos_notification', { options })
        return true
      } catch {
        // Fall through to the Tauri notification API if the macOS-specific
        // Tauri command isn't available in this build (e.g. dev mode
        // running the web bundle without the Tauri runtime wired up).
      }
    }

    await invoke('plugin:notification|notify', { options })
    return true
  }

  if ('Notification' in window && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    const notification = new Notification(options.title, {
      body: options.body,
      icon: options.icon,
      silent: options.silent,
    })
    notification.onclick = () => {
      window.focus()
      notification.close()
    }
    return true
  }
  return false
}