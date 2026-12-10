import { expect, it, vi } from 'vitest'
import { h, KeepAlive, provide, reactive } from 'vue'
import { routeLocationKey, type RouteLocationNormalizedLoaded } from 'vue-router'
import { flush, renderView } from '../helpers/vue-node-renderer'
import { useChatDraft } from '@/views/chat/hooks/chat-draft'
import { encryptChatId } from '@/lib/chat/chat-route-id'
import { useChatRouteId } from '@/views/chat/hooks/chat-route'

const io = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: io.fetch }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/stores/temp', async () => {
  const { ref } = await import('vue')
  return { useTempStore: () => ({ urlTokenKey: ref(new Uint8Array(32).fill(7)), app: ref({}) }) }
})
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))

it('reads a draft only from the displayed chat on initial load, navigation, and reactivation', async () => {
  io.fetch.mockReset().mockResolvedValue({ data: { keyValue: 'saved draft' } })
  const route = reactive({ fullPath: '', query: { id: '' } })
  const chatRoute = (id: string) => encryptChatId('peer:' + id, new Uint8Array(32).fill(7))
  const go = (id: string) => {
    route.query.id = id
    route.fullPath = '/chat?id=' + encodeURIComponent(id)
  }
  const Chat = { setup() {
    const text = useChatDraft(useChatRouteId().chatId)
    return () => h('div', text.value)
  } }
  const first = chatRoute('first')
  go(first)
  const view = renderView({ setup() {
    provide(routeLocationKey, route as RouteLocationNormalizedLoaded)
    return () => {
      const page = h(Chat, { key: route.fullPath })
      return h(KeepAlive, { max: 10 }, { default: () => [page] })
    }
  } })
  const requestedKeys = () => io.fetch.mock.calls.map(([, vars]) => vars.key)
  try {
    await flush()
    expect(requestedKeys()).toEqual(['chat_input_text:peer:first'])

    for (let i = 2; i <= 7; i++) {
      go(chatRoute(String(i)))
      await flush()
    }
    io.fetch.mockClear()
    go(chatRoute('target'))
    await flush()
    expect(requestedKeys()).toEqual(['chat_input_text:peer:target'])

    io.fetch.mockClear()
    go(first)
    await flush()
    expect(requestedKeys()).toEqual(['chat_input_text:peer:first'])
  } finally { view.unmount() }
})
