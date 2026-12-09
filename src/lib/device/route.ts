const devicePrefix = /^\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?=\/|[?#]|$)/i

export function deviceRouteId(path = globalThis.window?.location?.pathname ?? ''): string {
  return devicePrefix.exec(path)?.[1].toLowerCase() ?? ''
}

export function deviceRouteBase(id = deviceRouteId()): string {
  return id ? `/${id}` : ''
}

export function deviceRoutePath(path: string, id = deviceRouteId(path) || deviceRouteId()): string {
  const page = path.replace(devicePrefix, '')
  return deviceRouteBase(id) + (page.startsWith('/') ? page : '/' + page)
}
