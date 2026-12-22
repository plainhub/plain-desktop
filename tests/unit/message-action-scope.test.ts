import { afterEach, expect, it, vi } from 'vitest'
import { h, KeepAlive, ref, type Ref } from 'vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'
import MessagesView from '@/views/messages/MessagesView.vue'
import { openModal } from '@/components/modal'

const fixture = vi.hoisted(() => ({ trash: vi.fn(), route: { path: '', params: { threadId: '' } } }))
vi.mock('vue-router', () => ({ useRoute: () => fixture.route }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({}) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({}), urlTokenKey: ref(null) }) }))
vi.mock('@/stores/sms', () => ({ useSmsStore: () => ({ conversations: ref([]), participantFieldsSupported: ref(false) }) }))
vi.mock('@/plugins/router', () => ({}))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/views/messages/ExportSmsModal.vue', () => ({ default: {} }))
vi.mock('@/views/messages/SmsReviewModal.vue', () => ({ default: {} }))
vi.mock('@/views/messages/MessageChatHeader.vue', () => ({ default: { render: () => h('button') } }))
vi.mock('@/views/messages/MessageChatList.vue', () => ({ default: { render: () => h('section') } }))
vi.mock('@/views/messages/MessageChatInput.vue', () => ({ default: { render: () => null } }))
vi.mock('@/lib/api/query', () => ({ initLazyQuery: () => ({ fetch: vi.fn() }), smsConversationsGQL: '', smsConversationsWithAddressesGQL: '' }))
vi.mock('@/lib/sms-result-ledger', () => ({ subscribeSmsSendResults: vi.fn() }))
vi.mock('@/hooks/sms-trash', () => ({ useSmsTrash: () => ({ trash: fixture.trash }) }))
vi.mock('@/hooks/message-send', () => ({ useMessageSend: () => new Proxy({}, { get: () => ref(null) }) }))
vi.mock('@/hooks/message-thread', () => ({ useMessageThread: (id: Ref<string>) => ({
  applyThread: (value: string) => { id.value = value },
  subscribe: vi.fn(), unsubscribe: vi.fn(), setTerminalHandlers: vi.fn(),
  pendingSmsItems: ref([]), pendingMmsItems: ref([]), sortedItems: ref([]), items: ref([]),
  contactName: ref(''), contactAddress: ref(''), listError: ref(''), tags: ref([]),
  detailLoading: ref(true), loading: ref(true), loadingMore: ref(false),
}) }))

clientTemplate(MessagesView, 'src/views/messages/MessagesView.vue')
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function mountThread(id = '101', archived = false) {
  vi.stubGlobal('__IS_TAURI__', false)
  fixture.route = { path: (archived ? '/messages/archived/' : '/messages/') + id, params: { threadId: id } }
  return renderView({ render: () => h(KeepAlive, null, { default: () => h(MessagesView) }) })
}

it.each([false, true])('filters the export before the first page arrives (archived=%s)', archived => {
  const view = mountThread('101', archived)
  try {
    nodes(view.root).find(node => node.tag === 'button')!.props.onExport()
    const query = archived ? 'thread_id:101 archived:1' : 'thread_id:101'
    expect(openModal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ query }))
  } finally { view.unmount() }
})

it('does not open an unfiltered export without an active conversation', () => {
  const view = mountThread('')
  try {
    nodes(view.root).find(node => node.tag === 'button')!.props.onExport()
    expect(openModal).not.toHaveBeenCalled()
  } finally { view.unmount() }
})

it.each(['12', 'mms_12'])('trashes only message %s even when the thread is loading', id => {
  const view = mountThread()
  try {
    nodes(view.root).find(node => node.tag === 'section')!.props.onTrash({ id })
    expect(fixture.trash).toHaveBeenCalledExactlyOnceWith('ids:' + id)
  } finally { view.unmount() }
})
