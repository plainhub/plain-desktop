import { stringifyQuery, type RouteLocationNormalizedLoaded } from 'vue-router'

const previewKey = 'preview'

export function mediaPreviewId(route: RouteLocationNormalizedLoaded): string {
  const value = route.query[previewKey]
  return typeof value === 'string' ? value : ''
}

export function mediaPreviewLocation(route: RouteLocationNormalizedLoaded, id?: string) {
  const query = { ...route.query }
  if (id) query[previewKey] = id
  else delete query[previewKey]
  return { path: route.path, query, hash: route.hash }
}

export function mediaPageKey(route: RouteLocationNormalizedLoaded): string {
  if (!(previewKey in route.query) || route.path === '/media-preview') return route.fullPath
  const { path, query, hash } = mediaPreviewLocation(route)
  const encoded = stringifyQuery(query)
  return path + (encoded ? '?' + encoded : '') + hash
}
