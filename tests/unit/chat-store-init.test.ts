import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useChatStore } from '@/stores/chat'

const calls = vi.hoisted(() => ({ latest: vi.fn(), write: vi.fn() }))
vi.mock('@/lib/api/cache', () => ({ getCached: vi.fn(), setCached: calls.write }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: vi.fn(), onAttached: vi.fn() } }))
vi.mock('@/lib/chat/chat-cacher', () => ({ chatCacher: { load: calls.latest, latestChatMap: { value: {} } } }))
vi.mock('@/lib/chat/peer-cacher', () => ({
  peerCacher: { load: vi.fn(), peersMap: { value: new Map() }, onlineMap: { value: new Map() } },
}))
vi.mock('@/lib/chat/channel-cacher', () => ({ channelCacher: { load: vi.fn(), channels: { value: [] } } }))
vi.mock('@/plugins/eventbus', () => ({ default: { on: vi.fn() } }))
vi.mock('@/plugins/i18n', () => ({ i18n: {} }))
vi.mock('@/components/modal', () => ({}))
vi.mock('@/views/chat/ChannelInviteModal.vue', () => ({ default: {} }))

it('requests and caches a single conversation snapshot during initialization', async () => {
  setActivePinia(createPinia())
  useChatStore().init()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(calls.latest).toHaveBeenCalledTimes(1)
  expect(calls.write.mock.calls.map(([key]) => key).sort()).toEqual(['chat:channels', 'chat:latest_items', 'chat:peers'])
})
