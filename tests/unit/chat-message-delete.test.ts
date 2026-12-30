import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import { clientTemplate, fire, nodes, renderView } from '../helpers/vue-node-renderer'
import { ChatStatus } from '@/lib/status'
import ChatMessageItem from '@/views/chat/ChatMessageItem.vue'

const { contextmenu } = vi.hoisted(() => ({ contextmenu: vi.fn() }))
vi.mock('@/components/contextmenu', () => ({ contextmenu }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/format', () => ({ formatTime: () => '', formatDateTimeFull: () => '', formatDate: () => '' }))
vi.mock('@/lib/dom', () => ({ selectedTextWithin: () => '' }))
vi.mock('@/views/chat/hooks/reveal-file', () => ({ useRevealFile: () => ({ buildMediaMenuItems: () => [] }) }))
vi.mock('@/components/RawDataPopup.vue', () => ({ default: { setup: (_: unknown, { slots }: any) => () => h('span', slots.default()) } }))
vi.mock('@/views/chat/ChatLinkPreviews.vue', () => ({ default: { render: () => h('span') } }))
vi.mock('@/views/chat/ChatImages.vue', () => ({ default: {} }))
vi.mock('@/views/chat/ChatFiles.vue', () => ({ default: {} }))
vi.mock('@/views/chat/ChatShare.vue', () => ({ default: {} }))

it.each([true, false])('allows deleting a pending outgoing message (local=%s)', (localOutgoing) => {
  const onDelete = vi.fn()
  const component = clientTemplate({ ...ChatMessageItem }, 'src/views/chat/ChatMessageItem.vue')
  const view = renderView(component, {
    data: { id: 'fixture', fromId: 'me', toId: 'peer', createdAt: '2026-01-01T00:00:00Z', status: ChatStatus.PENDING,
      content: { __typename: 'ChatMessageContent', text: 'fixture', items: [] }, deliveryResults: [] },
    showDate: false, senderName: 'Me', sendingStatus: 'Sending', localOutgoing, deleteLoading: false, downloadInfo: null, peer: null, onDelete,
  }, { VDropdownMenu: { render: () => h('div') } })
  try {
    const message = nodes(view.root).find(node => node.props.class?.includes?.('chat-item'))!
    expect(message.props['data-message-id']).toBe('fixture')
    fire(message, 'onContextmenu', { preventDefault() {}, target: { closest: () => null }, clientX: 0, clientY: 0 })
    const entry = contextmenu.mock.lastCall?.[0].items.find((item: any) => item.label === 'delete_message')
    expect(entry?.disabled).toBe(false)
    entry.onClick()
    expect(onDelete).toHaveBeenCalledWith('fixture')
  } finally { view.unmount() }
})
