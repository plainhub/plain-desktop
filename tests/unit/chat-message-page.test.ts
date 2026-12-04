import { computed, h } from 'vue'
import { expect, it, vi } from 'vitest'
import { ChatStatus } from '@/lib/status'
import type { SubscriptionResults } from '@/lib/api/subscription-results'
import { useChatMessages } from '@/views/chat/hooks/chat-messages'
import { useChatUpload } from '@/views/chat/hooks/chat-upload'
import { content, flush, renderView } from '../helpers/vue-node-renderer'

type ChatEvent = {
  [Field in 'messagesCreated' | 'messagesUpdated' | 'messagesDeleted']: (data: SubscriptionResults[Field]) => void
}
const { fetch, subscriptions, upload, getUploads, toast } = vi.hoisted(() => ({
  fetch: vi.fn(),
  subscriptions: {} as Partial<ChatEvent>,
  upload: vi.fn(),
  getUploads: vi.fn(),
  toast: vi.fn(),
}))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: fetch }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {
  onAttached: () => () => {},
  subscribe: <Field extends keyof ChatEvent>(field: Field, handle: ChatEvent[Field]) => {
    subscriptions[field] = handle
    return () => { delete subscriptions[field] }
  },
} }))
vi.mock('@/lib/upload/upload-queue', () => ({ addUploadTaskAndWait: upload, removeUpload: vi.fn() }))
vi.mock('@/hooks/upload', () => ({ useChatFilesUpload: () => ({ getUploads }) }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: toast }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

it('requests the newest chat page and displays it oldest first without changing the response', async () => {
  const rows = [{ id: 'new' }, { id: 'old' }]
  fetch.mockResolvedValue({ data: { chatItems: rows } })
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'))
    return () => h('section')
  } })
  try {
    await flush()
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/chatItems\(query: \$query, offset: 0, limit: 200, sortBy: NEWEST_FIRST\)/),
      { query: 'peer:local' },
      { fresh: false },
    )
    expect(model.chatItems.value.map(item => item.id)).toEqual(['old', 'new'])
    expect(rows.map(item => item.id)).toEqual(['new', 'old'])
  } finally {
    view.unmount()
  }
})

it('replaces an attachment upload with one server message when the creation event arrives first', async () => {
  const uploaded = Promise.withResolvers<void>()
  const response = Promise.withResolvers<unknown>()
  const file = new File(['fixture'], 'fixture.txt')
  getUploads.mockReturnValue([{ id: 'fixture-upload', file }])
  upload.mockImplementation(async item => {
    await uploaded.promise
    item.fileHash = 'fixture-hash'
  })
  fetch.mockReset().mockImplementation((document: string) => {
    if (document.includes('mutation sendChatItems')) return response.promise
    if (document.includes('query ChatDownloadProgress')) return { data: { downloads: [] } }
    return { data: { chatItems: [] } }
  })
  const chatId = computed(() => 'peer:fixture-peer')
  const channelId = computed(() => '')
  let model!: ReturnType<typeof useChatMessages>
  let attachments!: ReturnType<typeof useChatUpload>
  const view = renderView({ setup() {
    model = useChatMessages(chatId)
    attachments = useChatUpload(chatId, channelId, '/fixture', () => {}, model.chatItems)
    return () => h('section', model.chatItems.value.map(item => h('div', { key: item.id }, item.id.startsWith('new_') ? 'uploading' : item.status)))
  } })
  let sent: Promise<void> | undefined
  try {
    await flush()
    sent = attachments.uploadMessage([{ file, type: 'FILE' }], 'Fixture caption', 'PLAIN')
    await flush()
    expect(content(view.root)).toBe('uploading')
    const temporary = model.chatItems.value[0]!
    uploaded.resolve()
    await flush()
    const server = { ...temporary, id: 'sent-attachment', toId: 'fixture-peer', status: ChatStatus.PENDING }
    subscriptions.messagesCreated!([server])
    await flush()
    expect(content(view.root)).toBe(ChatStatus.PENDING)

    const delivered = { ...server, status: ChatStatus.SENT }
    subscriptions.messagesUpdated!([delivered])
    response.resolve({ data: { sendChatItems: [delivered] } })
    await sent
    expect(model.chatItems.value.map(item => item.id)).toEqual(['sent-attachment'])
    expect(content(view.root)).toBe(ChatStatus.SENT)
  } finally {
    uploaded.resolve()
    response.resolve({ data: { sendChatItems: [] } })
    await sent?.catch(() => {})
    view.unmount()
  }
})

it.each([true, false])('displays one server message with creation event first = %s', async (eventFirst) => {
  fetch.mockReset().mockResolvedValueOnce({ data: { chatItems: [] } })
  const response = Promise.withResolvers<unknown>()
  fetch.mockReturnValueOnce(response.promise)
  const item: SubscriptionResults['messagesCreated'][number] = {
    id: 'sent-message', fromId: 'me', toId: 'fixture-peer', channelId: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    content: { __typename: 'ChatMessageContent', text: 'Fixture text', format: 'PLAIN', items: [], linkPreviews: [] },
    deliveryResults: [], status: ChatStatus.PENDING,
  }
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:fixture-peer'))
    return () => h('section', model.chatItems.value.map(item => h('div', { key: item.id }, item.status)))
  } })
  try {
    await flush()
    const sent = model.send('Fixture text', 'PLAIN')
    const delivered = { ...item, status: ChatStatus.SENT }
    if (eventFirst) {
      subscriptions.messagesCreated!([item])
      await flush()
      expect(content(view.root)).toBe(ChatStatus.PENDING)
      subscriptions.messagesUpdated!([delivered])
    }
    response.resolve({ data: { sendChatItems: [delivered] } })
    expect(await sent).toBe(true)
    if (!eventFirst) subscriptions.messagesCreated!([item])
    await flush()
    expect(content(view.root)).toBe(ChatStatus.SENT)
    expect(model.chatItems.value.map(item => item.id)).toEqual(['sent-message'])
    expect(fetch.mock.calls.filter(([document]) => document.includes('mutation sendChatItems'))).toHaveLength(1)

    subscriptions.messagesCreated!([{ ...delivered, id: 'another-message-with-the-same-text' }])
    expect(model.chatItems.value.map(item => item.id)).toEqual(['sent-message', 'another-message-with-the-same-text'])
  } finally {
    response.resolve({ data: { sendChatItems: [] } })
    view.unmount()
  }
})

it('reports a failed text send without leaving a message in the conversation', async () => {
  toast.mockClear()
  fetch.mockReset().mockResolvedValueOnce({ data: { chatItems: [] } }).mockRejectedValueOnce(new Error('Fixture send failed'))
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:fixture-peer'))
    return () => h('section')
  } })
  try {
    await flush()
    expect(await model.send('Fixture text', 'PLAIN')).toBe(false)
    expect(model.chatItems.value).toEqual([])
    expect(toast).toHaveBeenCalledExactlyOnceWith('send_failed', 'error')
  } finally {
    view.unmount()
  }
})
