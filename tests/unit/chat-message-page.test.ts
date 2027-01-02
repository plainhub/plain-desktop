import { computed, h, KeepAlive, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import ChatView from '@/views/chat/ChatView.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import VTextField from '@/components/base/VTextField.vue'
import EmojiTextField from '@/components/EmojiTextField.vue'
import FileThumb from '@/components/files/FileThumb.vue'
import MessageComposer from '@/components/MessageComposer.vue'
import ChatInput from '@/views/chat/ChatInput.vue'
import MessageDraftAttachment from '@/components/MessageDraftAttachment.vue'
import { ChatStatus } from '@/lib/status'
import { peerCacher } from '@/lib/chat/peer-cacher'
import type { SubscriptionResults } from '@/lib/api/subscription-results'
import { useChatMessages } from '@/views/chat/hooks/chat-messages'
import { useChatUpload } from '@/views/chat/hooks/chat-upload'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

type ChatEvent = {
  [Field in 'messagesCreated' | 'messagesUpdated' | 'messagesDeleted']: (data: SubscriptionResults[Field]) => void
}
const { fetch, subscriptions, upload, getUploads, toast, prompt, graphqlContext } = vi.hoisted(() => ({
  fetch: vi.fn(),
  subscriptions: {} as Partial<ChatEvent>,
  upload: vi.fn(),
  getUploads: vi.fn(),
  toast: vi.fn(),
  prompt: vi.fn(),
  graphqlContext: vi.fn(() => 'fixture-device'),
}))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: fetch, getGraphqlContextKey: graphqlContext }))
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
      expect.stringMatching(/chatItems\(query: \$query, offset: \$offset, limit: \$limit, sortBy: NEWEST_FIRST\)/),
      { query: 'peer:local' },
      { fresh: false },
    )
    expect(model.chatItems.value.map(item => item.id)).toEqual(['old', 'new'])
    expect(rows.map(item => item.id)).toEqual(['new', 'old'])
  } finally {
    view.unmount()
  }
})

it('deletes the selected chat IDs through the same mutation for one or several messages', async () => {
  fetch.mockReset().mockResolvedValueOnce({ data: { chatItems: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } })
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'))
    return () => h('section')
  } })
  try {
    await flush()
    fetch.mockClear().mockResolvedValueOnce({ data: { deleteChatItems: { affectedCount: 1 } } })
    await model.deleteMessage('b')
    expect(model.chatItems.value.map(row => row.id)).toEqual(['c', 'a'])
    fetch.mockResolvedValueOnce({ data: { deleteChatItems: { affectedCount: 2 } } })
    await model.clearMessages()
    expect(model.chatItems.value).toEqual([])
    expect(fetch.mock.calls.map(([document, variables]) => [document.includes('deleteChatItems(query: $query)'), variables])).toEqual([
      [true, { query: 'ids:=b' }],
      [true, { query: 'ids:=c,a' }],
    ])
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
    return () => h('section', attachments.messages.value.map(item => h('div', { key: item.id }, attachments.isLocalOutgoing(item.id) ? 'uploading' : item.status)))
  } })
  let sent: Promise<void> | undefined
  try {
    await flush()
    sent = attachments.sendMessage([{ id: 'fixture-id', file, type: 'FILE' }], 'Fixture caption', 'PLAIN')
    await flush()
    expect(content(view.root)).toBe('uploading')
    const temporary = attachments.messages.value[0]!
    uploaded.resolve()
    await flush()
    const server = { ...temporary, id: temporary.id, toId: 'fixture-peer', status: ChatStatus.PENDING }
    subscriptions.messagesCreated!([server])
    await flush()
    expect(content(view.root)).toBe(ChatStatus.PENDING)

    const delivered = { ...server, status: ChatStatus.SENT }
    subscriptions.messagesUpdated!([delivered])
    response.resolve({ data: { sendChatItems: [delivered] } })
    await sent
    expect(model.chatItems.value.map(item => item.id)).toEqual([temporary.id])
    expect(content(view.root)).toBe(ChatStatus.SENT)
  } finally {
    uploaded.resolve()
    response.resolve({ data: { sendChatItems: [] } })
    await sent?.catch(() => {})
    view.unmount()
  }
})

it.each([
  [true, true, ChatStatus.SENT],
  [true, false, ChatStatus.SENT],
  [true, false, ChatStatus.FAILED],
  [false, false, ChatStatus.SENT],
] as const)('displays one server message with creation first = %s, update = %s and status = %s', async (eventFirst, updateReceived, finalStatus) => {
  const response = Promise.withResolvers<unknown>()
  fetch.mockReset().mockImplementation((query: string) => query.includes('mutation sendChatItems')
    ? response.promise : { data: { downloads: [], chatItems: [] } })
  const item: SubscriptionResults['messagesCreated'][number] = {
    id: 'sent-message', fromId: 'me', toId: 'fixture-peer', channelId: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    content: { __typename: 'ChatMessageContent', text: 'Fixture text', format: 'PLAIN', items: [], linkPreviews: [] },
    deliveryResults: [], status: ChatStatus.PENDING,
  }
  let model!: ReturnType<typeof useChatMessages>
  let attachments!: ReturnType<typeof useChatUpload>
  const view = renderView({ setup() {
    const id = computed(() => 'peer:fixture-peer')
    model = useChatMessages(id)
    attachments = useChatUpload(id, computed(() => ''), '/fixture', () => {}, model.chatItems)
    return () => h('section', attachments.messages.value.map(item => h('div', { key: item.id }, item.status)))
  } })
  try {
    await flush()
    const sent = attachments.sendMessage([], 'Fixture text', 'PLAIN')
    await flush()
    item.id = attachments.messages.value[0]!.id
    const delivered = { ...item, status: finalStatus }
    if (eventFirst) {
      subscriptions.messagesCreated!([item])
      await flush()
      expect(content(view.root)).toBe(ChatStatus.PENDING)
      if (updateReceived) subscriptions.messagesUpdated!([delivered])
    }
    response.resolve({ data: { sendChatItems: [delivered] } })
    await sent
    if (!eventFirst) subscriptions.messagesCreated!([item])
    await flush()
    expect(content(view.root)).toBe(finalStatus)
    expect(model.chatItems.value.map(item => item.id)).toEqual([item.id])
    expect(fetch.mock.calls.filter(([document]) => document.includes('mutation sendChatItems'))).toHaveLength(1)

    subscriptions.messagesCreated!([{ ...delivered, id: 'another-message-with-the-same-text' }])
    expect(model.chatItems.value.map(item => item.id)).toEqual([item.id, 'another-message-with-the-same-text'])
  } finally {
    response.resolve({ data: { sendChatItems: [] } })
    view.unmount()
  }
})

const destination = ref('peer:first')
const selectedMessage = ref('')
const localTransportMode = ref(false)
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => localTransportMode.value }))
vi.mock('@/views/chat/hooks/chat-route', () => ({
  useChatRouteId: () => ({
    chatId: destination,
    peerId: computed(() => destination.value.startsWith('peer:') ? destination.value.slice(5) : ''),
    channelId: computed(() => destination.value.startsWith('channel:') ? destination.value.slice(8) : ''),
    isChannel: computed(() => destination.value.startsWith('channel:')),
    messageId: selectedMessage, appDir: '/fixture',
  }),
}))
vi.mock('@/views/chat/hooks/chat-data', () => ({
  useChatData: () => ({ peer: ref(null), channel: ref(null), pageTitle: 'Chat', getSenderName: () => 'Me' }),
}))
vi.mock('@/views/chat/ForwardMessageModal.vue', () => ({ default: {} }))
vi.mock('@/views/chat/components/CaptureShortcutModal.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn(), promptModal: prompt, Modal: { EVENT_PROMPT: 'prompt' } }))
vi.mock('@/views/chat/ChatMessageItem.vue', () => ({ default: {
  props: ['data', 'sendingStatus'],
  emits: ['retry', 'delete'],
  setup(props: { data: { id: string; status: string; content: { text: string } }; sendingStatus: string }, { emit }: { emit: (event: string, id: string) => void }) {
    return () => h('article', [
      props.data.content.text,
      props.data.status === 'FAILED' ? h('button', { onClick: () => emit('retry', props.data.id) }, 'Retry') : props.sendingStatus,
    ])
  },
} }))
clientTemplate(ChatView, 'src/views/chat/ChatView.vue')
vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))
clientTemplate(EmojiTextField, 'src/components/EmojiTextField.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
clientTemplate(VTextField, 'src/components/base/VTextField.vue')
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')
clientTemplate(MessageComposer, 'src/components/MessageComposer.vue')
clientTemplate(ChatInput, 'src/views/chat/ChatInput.vue')
clientTemplate(MessageDraftAttachment, 'src/components/MessageDraftAttachment.vue')

const openMedia = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open: openMedia }) }))

it('previews local media inside the field and removes only the selected attachment', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const files = [new File(['image'], 'photo.png'), new File(['video'], 'clip.mp4'), new File(['text'], 'notes.txt')]
  const remove = vi.fn()
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const attachments = files.map((file, index) => ({ type: 'FILE', file, id: 'photo-' + index }))
  const view = renderView(ChatInput, {
    modelValue: 'caption', createLoading: false, attachments, onRemoveAttachment: remove,
  }, {
    EmojiTextField, VTextField, VDropdown: { render: () => null },
    VIconButton, VCircularProgress: { render: () => null },
  })
  try {
    const field = nodes(view.root).find(node => node.props.class?.split(' ').includes('v-text-field'))!
    expect(field.props.class).not.toContain('is-filled')
    const inside = nodes(field)
    expect(inside.some(node => node.props.class === 'staged-attachments')).toBe(true)
    expect(content(field)).not.toContain('notes.txt')
    expect(inside.some(node => node.props['aria-label'] === 'notes.txt')).toBe(true)
    expect(content(field)).not.toContain('photo.png')
    expect(inside.some(node => node.props.src === '/ficons/txt.svg')).toBe(true)
    for (const [tag, name] of [['img', 'photo.png'], ['video', 'clip.mp4']] as const) {
      const media = inside.find(node => node.tag === tag && node.props.src?.startsWith('blob:'))!
      expect(media.parent?.tag).toBe('button')
      click(media.parent!)
      expect(openMedia).toHaveBeenLastCalledWith(0, [expect.objectContaining({ name, src: media.props.src })], true)
    }
    const clip = inside.find(node => node.tag === 'video')!
    const element = { duration: 0.08, currentTime: 0 }
    fire(clip, 'onLoadedmetadata', { currentTarget: element })
    expect(element.currentTime).toBeCloseTo(0.04)
    fire(clip, 'onError', {})
    await flush()
    expect(nodes(field).some(node => node.props.src === '/ficons/mp4.svg')).toBe(true)
    const removeClip = inside.find(node => node.props['aria-label'] === 'remove: clip.mp4')!
    expect(removeClip.props.class.split(' ')).toContain('filled')
    const send = inside.find(node => node.props.class?.split(' ').includes('toolbar-send'))!
    expect(send.props.class.split(' ')).not.toContain('filled')
    click(removeClip)
    expect(remove).toHaveBeenCalledExactlyOnceWith(attachments[1]!.id)
    expect(openMedia).toHaveBeenCalledTimes(2)
    expect(revoke).not.toHaveBeenCalled()
    view.unmount()
    expect(revoke).toHaveBeenCalledTimes(2)
    for (const [, sources] of openMedia.mock.calls) expect(revoke).toHaveBeenCalledWith(sources[0].src)
  } finally {
    vi.unstubAllGlobals()
    revoke.mockRestore()
  }
})

it('keeps each remaining thumbnail, preview URL and remove button when a same-name photo is removed', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  destination.value = 'peer:first'
  const view = renderView(ChatView, {}, {
    EmojiTextField, VTextField, VDropdown: { render: () => null },
    VIconButton, VCircularProgress: { render: () => null },
  })
  const all = () => nodes(view.root)
  const images = () => all().filter(n => n.tag === 'img' && n.props.src?.startsWith('blob:'))
  const buttons = () => all().filter(n => n.props['aria-label'] === 'remove: same.png')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  try {
    await flush()
    const files = ['first', 'second', 'third'].map(data => new File([data], 'same.png', { type: 'image/png' }))
    fire(all().find(n => n.tag === 'input')!, 'onChange', { target: { files } })
    await flush()
    expect(images()).toHaveLength(3)
    const previewId = (image: ReturnType<typeof images>[number]) => {
      click(image.parent!)
      return openMedia.mock.lastCall![1][0].previewIdentity
    }
    const ids = images().map(previewId)
    expect(new Set(ids).size).toBe(3)
    const [, second, third] = images()
    const [firstUrl, secondUrl, thirdUrl] = images().map(n => n.props.src)
    const [firstButton, secondButton] = buttons()
    click(firstButton!)
    await flush()
    expect(images().map(n => n.props.src)).toEqual([secondUrl, thirdUrl])
    expect(images()[0] === second).toBe(true)
    expect(buttons()[0] === secondButton).toBe(true)
    expect(buttons().includes(firstButton!)).toBe(false)
    expect(revoke).toHaveBeenCalledExactlyOnceWith(firstUrl)
    expect(previewId(second!)).toBe(ids[1])
    expect(openMedia).toHaveBeenLastCalledWith(0, [expect.objectContaining({ src: secondUrl })], true)
    click(secondButton!)
    await flush()
    expect(images()[0] === third).toBe(true)
    expect(revoke).toHaveBeenCalledTimes(2)
    fire(all().find(n => n.tag === 'input')!, 'onChange', { target: { files: [files[2]] } })
    await flush()
    const [remaining, repeated] = images().map(previewId)
    expect(remaining).toBe(ids[2])
    expect(repeated).toEqual(expect.any(String))
    expect(ids).not.toContain(repeated)
  } finally {
    view.unmount()
    revoke.mockRestore()
    vi.unstubAllGlobals()
  }
})

it.each(['text', 'upload', 'submit'])('clears the composer and retries a failed %s in its original chat', async failure => {
  vi.stubGlobal('__IS_TAURI__', false)
  destination.value = 'peer:first'
  const blocked = Promise.withResolvers<void>()
  const file = new File(['fixture'], 'original.txt')
  const next = new File(['next'], 'next.txt')
  getUploads.mockImplementation((_dir, files: File[]) => files.map(file => ({ file, id: 'fixture-upload' })))
  upload.mockReset().mockImplementation(async item => { item.fileHash = 'uploaded' })
  if (failure === 'upload') upload.mockImplementationOnce(() => blocked.promise)
  const submit = vi.fn().mockImplementation(({ id }) => ({ data: { sendChatItems: [{
    id, status: 'SENT', content: { __typename: 'ChatMessageContent', text: 'first', items: [] },
  }] } }))
  if (failure !== 'upload') submit.mockImplementationOnce(() => blocked.promise)
  fetch.mockReset().mockImplementation((query, variables) => query.includes('mutation sendChatItems')
    ? submit(variables) : { data: { chatItems: [], downloads: [], keyValue: '' } })
  const view = renderView(ChatView, {}, {
    EmojiTextField: { props: ['modelValue'], setup(props, { slots, emit }) {
      return () => h('section', [slots.header?.(), h('textarea', { value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }), slots.footer?.()])
    } },
    VIconButton: { render: () => h('button') },
    VDropdown: { render: () => null },
    VCircularProgress: { render: () => null },
  })
  const all = () => nodes(view.root)
  const textarea = () => all().find(n => n.tag === 'textarea')!
  const choose = (file: File) => fire(all().find(n => n.tag === 'input')!, 'onChange', { target: { files: [file] } })
  const rows = () => all().filter(n => n.tag === 'article')
  try {
    await flush()
    fire(textarea(), 'onInput', 'first')
    if (failure !== 'text') choose(file)
    await flush()
    if (failure !== 'text') expect(all().some(node => node.props['aria-label'] === 'remove: ' + file.name)).toBe(true)
    click(all().find(n => n.props.class === 'toolbar-send')!)
    await flush()
    expect(all().some(n => n.props.class === 'staged-attachments')).toBe(false)
    expect(textarea().props.value).toBe('')
    expect(rows().map(content)).toEqual([expect.stringContaining('firstsending')])
    fire(textarea(), 'onInput', 'next')
    choose(next)
    blocked.reject(new Error('Fixture failure'))
    await flush()
    expect(rows().map(content)).toEqual(['firstRetry'])
    expect(textarea().props.value).toBe('next')
    expect(all().some(node => node.props['aria-label'] === 'remove: ' + next.name)).toBe(true)
    expect(all().some(node => node.props['aria-label'] === 'remove: ' + file.name)).toBe(false)
    destination.value = 'peer:second'
    await flush()
    expect(rows()).toHaveLength(0)
    destination.value = 'peer:first'
    await flush()
    expect(rows().map(content)).toEqual(['firstRetry'])
    const retry = nodes(rows()[0]!).find(n => n.tag === 'button')!
    click(retry)
    click(retry)
    await flush()
    expect(rows()).toHaveLength(1)
    expect(content(rows()[0]!)).not.toContain('Retry')
    expect(all().some(node => node.props['aria-label'] === 'remove: ' + next.name)).toBe(true)
    expect(upload).toHaveBeenCalledTimes(failure === 'text' ? 0 : failure === 'upload' ? 2 : 1)
    expect(submit).toHaveBeenCalledTimes(failure === 'upload' ? 1 : 2)
    expect(submit).toHaveBeenLastCalledWith({ id: expect.stringMatching(/-7[0-9a-f]{3}-/), targets: ['peer:first'], content: { message: {
      text: 'first', format: 'PLAIN', items: failure === 'text' ? [] : [{ type: 'FILE', attachment: expect.objectContaining({ fileName: file.name, uri: 'fid:uploaded' }) }],
    } } })
  } finally {
    blocked.resolve()
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('reuses uploaded files across retries and releases previews when the failed message is deleted', async () => {
  const id = computed(() => 'peer:fixture-peer')
  const files = ['one.txt', 'two.txt'].map(name => new File([name], name))
  const uploads = files.map((file, index) => ({ id: 'part-' + index, file, uploadedSize: 0 }))
  getUploads.mockReturnValue(uploads)
  const starts: number[] = []
  upload.mockReset().mockImplementation(async item => {
    if (item === uploads[0]) item.fileHash = 'done'
    else {
      starts.push(item.uploadedSize)
      item.uploadedSize = 5
      throw new Error('Fixture failure')
    }
  })
  fetch.mockReset().mockResolvedValue({ data: { chatItems: [], downloads: [] } })
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  let model!: ReturnType<typeof useChatMessages>
  let chat!: ReturnType<typeof useChatUpload>
  const view = renderView({ setup() {
    model = useChatMessages(id)
    chat = useChatUpload(id, computed(() => ''), '/fixture', () => {}, model.chatItems)
    return () => h('section')
  } })
  try {
    await flush()
    await chat.sendMessage(files.map((file, index) => ({ type: 'FILE', file, id: 'attachment-' + index })), '', 'PLAIN')
    const failed = chat.messages.value[0]!
    expect(failed.status).toBe(ChatStatus.FAILED)
    await chat.retrySend(failed.id)
    expect(upload.mock.calls.map(([item]) => item.id)).toEqual(['part-0', 'part-1', 'part-1'])
    expect(starts).toEqual([0, 0])
    expect(chat.messages.value).toMatchObject([{ id: failed.id, status: ChatStatus.FAILED }])
    expect(revoke).not.toHaveBeenCalled()
    model.deleteMessage(failed.id)
    expect(chat.messages.value).toEqual([])
    expect(revoke).toHaveBeenCalledTimes(2)
    await chat.retrySend(failed.id)
    expect(upload).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls.some(([query]) => query.includes('mutation'))).toBe(false)
  } finally {
    view.unmount()
    revoke.mockRestore()
  }
})

it.each(['send', 'picker-cancel', 'share-cancel', 'switch-chat', 'switch-device', 'reselect', 'reselect-cancel', 'reselect-switch-device'])('shares a folder from ChatInput: %s', async action => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-01T00:00:00Z'))
  destination.value = 'peer:first'
  graphqlContext.mockReturnValue('fixture-device')
  const picker = Promise.withResolvers<string | undefined>()
  const confirm = Promise.withResolvers<{ type: 'confirm' | 'reselect'; name: string; expiryHours: number } | undefined>()
  const reselect = Promise.withResolvers<string | undefined>()
  const sendAgain = Promise.withResolvers<{ type: 'confirm'; name: string; expiryHours: number }>()
  prompt.mockReset().mockReturnValueOnce(picker.promise).mockReturnValueOnce(confirm.promise)
    .mockReturnValueOnce(reselect.promise).mockReturnValueOnce(sendAgain.promise)
  fetch.mockReset().mockImplementation((document, variables) => {
    if (document.includes('mutation createShare')) return { data: { createShare: { id: 'fixture-share' } } }
    if (document.includes('mutation sendChatItems')) return { data: { sendChatItems: [{ id: variables.id }] } }
    return { data: { chatItems: [], downloads: [], keyValue: '' } }
  })
  const view = renderView(ChatView, {}, {
    EmojiTextField: { props: ['modelValue'], setup(props, { slots, emit }) {
      return () => h('section', [slots.header?.(), h('textarea', { value: props.modelValue, onInput: value => emit('update:modelValue', value) }), slots.footer?.()])
    } },
    VIconButton: { setup: (_, { slots }) => () => h('button', slots.default?.()) },
    VDropdown: { render: () => null },
    VCircularProgress: { render: () => null },
  })
  const sends = () => fetch.mock.calls.filter(([document]) => document.includes('mutation sendChatItems'))
  const textarea = () => nodes(view.root).find(node => node.tag === 'textarea')!
  try {
    await flush()
    fire(textarea(), 'onInput', 'Unsent text')
    const share = nodes(view.root).find(node => node.props['aria-label'] === 'share_folder')!
    expect(nodes(share).map(node => node.tag)).toContain('i-lucide:folders')
    click(share)
    click(share)
    await vi.dynamicImportSettled()
    expect(prompt).toHaveBeenCalledExactlyOnceWith(expect.any(Object), { allowRoot: false })
    expect(sends()).toHaveLength(0)
    picker.resolve(action === 'picker-cancel' ? undefined : '/media/fixture/Reports')
    await flush()
    expect(sends()).toHaveLength(0)
    if (action === 'picker-cancel') {
      expect(prompt).toHaveBeenCalledTimes(1)
    } else {
      expect(prompt.mock.calls[1][1]).toEqual({ path: '/media/fixture/Reports', initialName: undefined, initialExpiryHours: undefined })
      if (action === 'switch-chat') destination.value = 'peer:second'
      if (action === 'switch-device') graphqlContext.mockReturnValue('another-device')
      confirm.resolve(action === 'share-cancel' ? undefined : { type: action.startsWith('reselect') ? 'reselect' : 'confirm', name: 'Team Reports', expiryHours: 168 })
      await flush()
      if (action.startsWith('reselect')) {
        expect(sends()).toHaveLength(0)
        expect(prompt.mock.calls[2][1]).toEqual({ allowRoot: false, initialPath: '/media/fixture/Reports' })
        if (action === 'reselect-switch-device') graphqlContext.mockReturnValue('another-device')
        reselect.resolve(action === 'reselect-cancel' ? undefined : '/media/fixture/Photos')
        await flush()
        expect(sends()).toHaveLength(0)
        if (action === 'reselect-switch-device') {
          expect(prompt).toHaveBeenCalledTimes(3)
        } else {
          expect(prompt.mock.calls[3][1]).toEqual(action === 'reselect-cancel'
            ? { path: '/media/fixture/Reports', initialName: 'Team Reports', initialExpiryHours: 168 }
            : { path: '/media/fixture/Photos', initialName: undefined, initialExpiryHours: 168 })
          sendAgain.resolve({ type: 'confirm', name: action === 'reselect-cancel' ? 'Team Reports' : 'Photos', expiryHours: 168 })
          await flush()
        }
      }
    }
    if (['send', 'reselect', 'reselect-cancel'].includes(action)) {
      expect(sends()).toHaveLength(1)
      expect(sends()[0][1]).toEqual({
        id: expect.stringMatching(/-7[0-9a-f]{3}-/), targets: ['peer:first'], content: { share: { shareId: 'fixture-share' } },
      })
      const create = fetch.mock.calls.filter(([document]) => document.includes('mutation createShare'))
      expect(create).toHaveLength(1)
      const folder = action === 'reselect' ? 'Photos' : 'Reports'
      expect(create[0][1]).toEqual({ input: {
        name: action === 'reselect' ? 'Photos' : 'Team Reports', expiresAt: '2026-01-08T00:00:00.000Z',
        password: '', readOnly: true, data: [{ virtualPath: '/' + folder, realPath: '/media/fixture/' + folder, isDir: true }],
      } })

    } else {
      expect(sends()).toHaveLength(0)
    }
    if (action !== 'switch-chat') expect(textarea().props.value).toBe('Unsent text')
  } finally {
    view.unmount()
    vi.mocked(Date.now).mockRestore()
    vi.unstubAllGlobals()
  }
})

it('edits the existing message without deleting attachments or reloading the conversation', async () => {
  const original = {
    id: 'editable', fromId: 'me', toId: 'local', status: ChatStatus.SENT,
    content: { __typename: 'ChatMessageContent', text: 'Before', format: 'PLAIN', items: [
      { type: 'FILE', attachment: { id: 'fixture-attachment' } },
    ], linkPreviews: [] },
  }
  const received = { ...original, id: 'received', fromId: 'fixture-peer' }
  const saved = { ...original, content: { ...original.content, text: 'After\nSecond line' } }
  fetch.mockReset().mockImplementation((document: string) => document.includes('mutation updateChatItem')
    ? { data: { updateChatItem: saved } } : { data: { chatItems: [received, original] } })
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'))
    return () => h('section')
  } })
  try {
    await flush()
    expect(await model.editMessage('received', 'Cannot edit')).toBe(false)
    expect(await model.editMessage('editable', '   ')).toBe(false)
    expect(await model.editMessage('editable', saved.content.text)).toBe(true)
    expect(fetch.mock.calls.filter(([document]) => document.includes('mutation updateChatItem'))).toHaveLength(1)
    expect(fetch.mock.calls.filter(([document]) => document.includes('chatItems(query:'))).toHaveLength(1)
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('mutation updateChatItem'), { id: 'editable', content: { message: { text: saved.content.text, format: original.content.format, items: original.content.items } } }, { dedupe: false })
    expect(model.chatItems.value).toMatchObject([saved, received])
  } finally {
    view.unmount()
  }
})


it('loads older pages in the same conversation to reach the selected search message', async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: `recent-${i}` }))
  fetch.mockReset().mockResolvedValueOnce({ data: { chatItems: rows } })
    .mockResolvedValueOnce({ data: { chatItems: [{ id: 'recent-199' }, { id: 'older' }] } })
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'))
    return () => h('section')
  } })
  try {
    await flush()
    await model.loadThroughMessage('older', () => true)
    expect(fetch.mock.calls[1][1]).toEqual({ query: 'peer:local around:older', offset: 0, limit: 200 })
    expect(model.chatItems.value.map(item => item.id).slice(0, 3)).toEqual(['older', 'recent-199', 'recent-198'])
    await model.loadThroughMessage('older', () => true)
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
  }
})


it.each(['text', 'attachment'])('shows the actual active transport in the existing chat header while sending %s, including retry and completion', async kind => {
  vi.stubGlobal('__IS_TAURI__', false)
  localTransportMode.value = true
  destination.value = 'peer:first'
  const attempts = [Promise.withResolvers<any>(), Promise.withResolvers<any>()]
  const uploaded = Promise.withResolvers<void>()
  getUploads.mockImplementation((_dir, files: File[]) => files.map(file => ({ file, id: 'transport-fixture-upload' })))
  upload.mockReset().mockImplementation(async item => {
    await uploaded.promise
    item.fileHash = 'fixture-hash'
  })
  const submit = vi.fn().mockImplementation(() => attempts[submit.mock.calls.length - 1]!.promise)
  fetch.mockReset().mockImplementation((query, variables) => query.includes('mutation sendChatItems')
    ? submit(variables) : { data: { chatItems: [], downloads: [], keyValue: '' } })
  const view = renderView(ChatView, {}, {
    EmojiTextField: { props: ['modelValue'], setup(props, { slots, emit }) {
      return () => h('section', [slots.header?.(), h('textarea', { value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }), slots.footer?.()])
    } },
    VIconButton: { render: () => h('button') },
    VDropdown: { render: () => null },
    VCircularProgress: { render: () => null },
  })
  const all = () => nodes(view.root)
  const slot = () => all().find(node => node.props.class === 'chat-transport-slot')
  const badge = () => all().find(node => node.props.class === 'chat-transport-icon')
  const snapshot = (transport: 'LAN' | 'AWARE' | 'BLE' | null) => {
    peerCacher.setCurrentTransports({ active: [
      { peerId: 'unrelated', transport: 'BLE' },
      ...(transport ? [{ peerId: 'first', transport }] : []),
    ] })
  }
  try {
    await flush()
    const reserved = slot()
    expect(reserved).toBeDefined()
    snapshot('BLE') // a download alone must not show a send indicator
    await flush()
    expect(badge()).toBeUndefined()
    snapshot(null)
    fire(all().find(node => node.tag === 'textarea')!, 'onInput', 'fixture')
    if (kind === 'attachment') {
      fire(all().find(node => node.tag === 'input')!, 'onChange', { target: { files: [new File(['fixture'], 'fixture.txt')] } })
    }
    await flush()
    click(all().find(node => node.props.class === 'toolbar-send')!)
    await flush()
    if (kind === 'attachment') {
      expect(submit).not.toHaveBeenCalled()
      snapshot('BLE') // another download during local attachment staging is not sending
      await flush()
      expect(badge()).toBeUndefined()
      snapshot(null)
      uploaded.resolve()
      await flush()
    }
    expect(submit).toHaveBeenCalledTimes(1)
    expect(badge()).toBeUndefined()
    for (const [transport, name, icon] of [
      ['LAN', 'Wi-Fi', 'wifi-rounded'],
      ['AWARE', 'Wi-Fi Aware', 'wifi-tethering-rounded'],
      ['BLE', 'Bluetooth', 'bluetooth-rounded'],
    ] as const) {
      snapshot(transport)
      await flush()
      expect(slot()).toBe(reserved)
      expect(badge()?.props['aria-label']).toBe('sending · ' + name)
      expect(nodes(badge()!).map(node => node.tag)).toContain('i-material-symbols:' + icon)
      expect(all().filter(node => node.props.class === 'chat-transport-icon')).toHaveLength(1)
    }
    snapshot(null)
    await flush()
    expect(badge()).toBeUndefined()
    snapshot('BLE')
    await flush()
    expect(badge()).toBeDefined()
    attempts[0]!.reject(new Error('Fixture failure'))
    await flush()
    expect(badge()).toBeUndefined() // even if another operation keeps the peer transport active
    click(all().find(node => node.tag === 'button' && content(node) === 'Retry')!)
    await flush()
    expect(submit).toHaveBeenCalledTimes(2)
    expect(badge()).toBeDefined()
    const id = submit.mock.calls[1]![0].id
    attempts[1]!.resolve({ data: { sendChatItems: [{
      id, status: 'SENT', content: { __typename: 'ChatMessageContent', text: 'fixture', items: [] },
    }] } })
    await flush()
    expect(badge()).toBeUndefined()
    expect(slot()).toBe(reserved)
    for (const target of ['peer:local', 'channel:fixture']) {
      destination.value = target
      await flush()
      expect(slot()).toBeUndefined()
    }
    destination.value = 'peer:first'
    await flush()
    localTransportMode.value = false
    await flush()
    expect(slot()).toBeUndefined()
  } finally {
    uploaded.resolve()
    for (const attempt of attempts) attempt.resolve({ data: { sendChatItems: [] } })
    peerCacher.setCurrentTransports({ active: [] })
    localTransportMode.value = false
    destination.value = 'peer:first'
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('reads one bounded window around a deep hit and joins both adjacent pages without gaps', async () => {
  const rows = Array.from({ length: 10000 }, (_, i) => ({ id: `msg${i}` }))
  fetch.mockReset().mockImplementation(async (_, { query, offset = 0 }) => {
    const page: Record<string, typeof rows> = {
      'peer:local': rows.slice(0, 200),
      'peer:local around:msg8000': rows.slice(7900, 8100),
      'peer:local after:msg7900': rows.slice(7700, 7900),
      'peer:local before:msg8099': rows.slice(8100, 8300),
      'peer:local around:gone': [],
    }
    return { data: { chatItems: offset ? [] : page[query] } }
  })
  const id = ref('msg8000')
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'), computed(() => id.value))
    return () => h('section')
  } })
  try {
    await flush()
    await model.loadThroughMessage(id.value, () => true)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(model.chatItems.value.length).toBeLessThanOrEqual(400)
    const ids = () => model.chatItems.value.filter(model.inWindow).map(item => item.id)
    expect(ids()).toEqual(rows.slice(7900, 8100).reverse().map(row => row.id))
    await model.loadAdjacent('before', () => true)
    await model.loadAdjacent('after', () => true)
    expect(ids()).toEqual(rows.slice(7700, 8300).reverse().map(row => row.id))
    await model.loadThroughMessage('gone', () => true)
    expect(fetch).toHaveBeenCalledTimes(5)
    id.value = ''
    await flush()
    expect(ids()).toEqual(rows.slice(0, 200).reverse().map(row => row.id))
  } finally {
    view.unmount()
  }
})

it('ignores a late chat window after the search activation ended', async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: `recent-${i}` }))
  fetch.mockReset().mockResolvedValueOnce({ data: { chatItems: rows } })
    .mockResolvedValueOnce({ data: { chatItems: [{ id: 'late' }] } })
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'))
    return () => h('section')
  } })
  try {
    await flush()
    let active = true
    const pending = model.loadThroughMessage('late', () => active)
    active = false
    await pending
    expect(model.chatItems.value).toHaveLength(200)
  } finally {
    view.unmount()
  }
})

it('still locates an older message after a deletion shrinks the latest page', async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ id: 'msg' + i }))
  fetch.mockReset().mockResolvedValueOnce({ data: { chatItems: rows.slice(0, 200) } })
    .mockResolvedValueOnce({ data: { chatItems: rows.slice(600, 800) } })
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'))
    return () => h('section')
  } })
  try {
    await flush()
    subscriptions.messagesDeleted!('ids=msg5')
    expect(model.chatItems.value).toHaveLength(199)
    await model.loadThroughMessage('msg700', () => true)
    expect(model.chatItems.value.some(item => item.id === 'msg700')).toBe(true)
    expect(fetch.mock.calls.map(([, variables]) => variables.query)).toEqual(['peer:local', 'peer:local around:msg700'])
  } finally {
    view.unmount()
  }
})

it.each(['before', 'after'] as const)('continues %s a deleted boundary without skipping messages', async direction => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ id: 'msg' + i }))
  const before = direction === 'before'
  const edge = before ? 799 : 600
  const page = Promise.withResolvers<{ data: { chatItems: typeof rows } }>()
  fetch.mockReset().mockResolvedValueOnce({ data: { chatItems: rows.slice(0, 200) } })
    .mockResolvedValueOnce({ data: { chatItems: rows.slice(600, 800) } })
    .mockReturnValueOnce(page.promise)
    .mockResolvedValueOnce({ data: { chatItems: before ? rows.slice(800) : rows.slice(400, 600) } })
  let model!: ReturnType<typeof useChatMessages>
  const view = renderView({ setup() {
    model = useChatMessages(computed(() => 'peer:local'))
    return () => h('section')
  } })
  try {
    await flush()
    await model.loadThroughMessage('msg700', () => true)
    const pending = model.loadAdjacent(direction, () => true)
    subscriptions.messagesDeleted!('ids=msg' + edge)
    page.resolve({ data: { chatItems: [] } })
    await pending
    expect(fetch.mock.calls.slice(2).map(([, variables]) => variables.query)).toEqual([
      'peer:local ' + direction + ':msg' + edge,
      'peer:local ' + direction + ':msg' + (before ? 798 : 601),
    ])
    const expected = before ? rows.slice(600) : rows.slice(400, 800)
    expect(model.chatItems.value.filter(model.inWindow).map(item => item.id))
      .toEqual(expected.filter(item => item.id !== 'msg' + edge).reverse().map(item => item.id))
  } finally {
    view.unmount()
  }
})

it.each(['message-5', 'message-320', 'missing'])('handles search hit %s when reopening a cached conversation', async id => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('CSS', { escape: (id: string) => id })
  vi.stubGlobal('localStorage', { getItem: () => null })
  const open = ref(true)
  const rows = Array.from({ length: 400 }, (_, i) => ({
    id: `message-${i}`, createdAt: '2026-01-01T00:00:00Z',
    content: { __typename: 'ChatMessageContent', format: 'PLAIN', text: `Chat message ${i}`, items: [] },
  }))
  const scrollIntoView = vi.fn()
  const querySelector = vi.fn(() => ({ scrollIntoView }))
  fetch.mockReset().mockImplementation(async (document, { query } = {}) => {
    if (document.includes('chatItems(query:')) {
      if (query === 'peer:first') return { data: { chatItems: rows.slice(0, 200) } }
      if (query === 'peer:first around:message-320') return { data: { chatItems: rows.slice(220) } }
      if (query === 'peer:first around:missing') return { data: { chatItems: [] } }
      throw new Error(`Unexpected chat query: ${query}`)
    }
    return { data: { downloads: [], keyValue: '' } }
  })
  toast.mockClear()
  const view = renderView({
    setup: () => () => h(KeepAlive, null, () => open.value ? h(ChatView, { key: 'peer:first' }) : h('section', 'Search')),
  }, {}, {
    EmojiTextField: { render: () => null },
    VIconButton: { render: () => h('button') },
    VDropdown: { render: () => null },
    VCircularProgress: { render: () => null },
  }, element => Object.assign(element, { querySelector }))
  try {
    await flush()
    destination.value = 'peer:local'
    open.value = false
    await flush()
    destination.value = 'peer:first'
    selectedMessage.value = id
    open.value = true
    await flush()
    const queries = fetch.mock.calls.filter(([document]) => document.includes('chatItems(query:')).map(([, { query }]) => query)
    expect(queries).toEqual(['peer:first', 'peer:first', ...(id === 'message-5' ? [] : [`peer:first around:${id}`])])
    if (id === 'missing') {
      expect(toast).toHaveBeenCalledExactlyOnceWith('search_no_results', 'error')
      expect(scrollIntoView).not.toHaveBeenCalled()
    } else {
      expect(content(view.root)).toContain(id.replace('message-', 'Chat message '))
      expect(querySelector).toHaveBeenCalledWith(`[data-message-id="${id}"]`)
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
      expect(toast).not.toHaveBeenCalled()
    }
  } finally {
    view.unmount()
    selectedMessage.value = ''
    fetch.mockReset()
    toast.mockClear()
    vi.unstubAllGlobals()
  }
})
