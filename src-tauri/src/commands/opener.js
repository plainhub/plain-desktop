window.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey) return
  const link = event.composedPath().find(node => node instanceof HTMLAnchorElement)
  if (!link?.href || (link.target !== '_blank' && !event.ctrlKey && !event.shiftKey)) return
  if (!['http:', 'https:', 'mailto:', 'tel:'].includes(link.protocol)) return
  event.preventDefault()
  window.__TAURI_INTERNALS__.invoke('plugin:opener|open_url', { url: link.href })
})
