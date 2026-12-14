import type { RouteLocationNormalizedLoaded } from 'vue-router'
import { decryptChatId } from '@/lib/chat/chat-route-id'
import { mediaPageKey } from '@/lib/media/preview-route'

export function mainPageKey(route: RouteLocationNormalizedLoaded, urlTokenKey: Uint8Array | null): string {
  if (route.path !== '/chat') return mediaPageKey(route)
  const id = typeof route.query.id === 'string' ? route.query.id : ''
  return '/chat/' + decryptChatId(id, urlTokenKey)
}
