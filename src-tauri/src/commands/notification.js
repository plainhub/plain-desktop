(() => {
  const invoke = window.__TAURI_INTERNALS__.invoke
  let permission = 'default'
  window.Notification = class Notification {
    static get permission() { return permission }
    static async requestPermission() {
      permission = await invoke('plugin:notification|request_permission')
      return permission
    }
    constructor(title, options) {
      invoke('plugin:notification|notify', { options: { ...options, title } })
    }
  }
  invoke('plugin:notification|is_permission_granted').then(granted => {
    if (permission === 'default' && granted !== null) permission = granted ? 'granted' : 'denied'
  }, () => { permission = 'denied' })
})()
