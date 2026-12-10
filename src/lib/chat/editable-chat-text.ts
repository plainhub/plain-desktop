import type { IChatItem } from '@/lib/interfaces'
import { ChatStatus } from '@/lib/status'

export function editableChatText(item: IChatItem): string | undefined {
  if (item.fromId === 'me' && !item.id.startsWith('new_') && item.status !== ChatStatus.PENDING &&
      item.content.__typename === 'ChatMessageContent') {
    return item.content.text || undefined
  }
}
