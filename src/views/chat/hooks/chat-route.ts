import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { useMainStore } from '@/stores/main'
import { decryptChatId } from '@/lib/chat/chat-route-id'
import { replacePath } from '@/plugins/router'

export function useChatRouteId() {
  const route = useRoute()
  const store = useMainStore()
  const { urlTokenKey, app } = storeToRefs(useTempStore())

  const routeId = computed(() => {
    const qid = route.query.id
    return typeof qid === 'string' ? qid : ''
  })

  const messageId = computed(() => typeof route.query.message === 'string' ? route.query.message : '')
  const chatId = computed(() => decryptChatId(routeId.value, urlTokenKey.value))
  const peerId = computed(() => (chatId.value.startsWith('peer:') ? chatId.value.slice(5) : ''))
  const channelId = computed(() => (chatId.value.startsWith('channel:') ? chatId.value.slice(8) : ''))
  const isChannel = computed(() => !!channelId.value)
  const appDir = app.value?.appDir ?? ''

  function openFolder() {
    replacePath(store, '/chat/app-files')
  }

  return { chatId, peerId, channelId, isChannel, routeId, messageId, appDir, openFolder }
}
