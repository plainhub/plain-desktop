import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, KeepAlive, ref } from 'vue'
import MessagesTrashView from '@/views/messages/MessagesTrashView.vue'
import MessageTrashActions from '@/views/messages/MessageTrashActions.vue'
import MessageListItem from '@/views/messages/MessageListItem.vue'
import ListTopBar from '@/components/ListTopBar.vue'
import DeleteConfirmPopup from '@/components/base/DeleteConfirmPopup.vue'
import { deleteSmsGQL, restoreSmsGQL } from '@/lib/api/mutation'
import { showActionError } from '@/hooks/show-action-error'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({
  list: vi.fn(), mutate: vi.fn(), counts: vi.fn(), listeners: new Map<string, () => void>(),
}))
const app = ref({ access: ['SMS'] })
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app }) }))
vi.mock('@/stores/sms', () => ({ useSmsStore: () => ({ fetchCounts: state.counts }) }))
vi.mock('@/hooks/contacts', () => ({ useContactName: () => ({ getDisplayName: (address: string) => address, loadContacts: vi.fn() }) }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/lib/format', () => ({ formatDateTime: (time: string) => time }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetchOp: state.list, gqlFetch: state.mutate }))
vi.mock('@/lib/api/subscription-client', () => {
  function subscribe(key: string, callback: () => void) {
    state.listeners.set(key, callback)
    return () => state.listeners.delete(key)
  }
  return { graphqlSubscriptions: { subscribe, onAttached: (fn: () => void) => subscribe('attached', fn) } }
})
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: { render: () => h('aside', 'Empty') } }))
vi.mock('@/components/virtualscroll', () => ({ default: {
  props: ['dataSources'],
  setup: (props: { dataSources: unknown[] }, { slots }: any) => () => h('section', props.dataSources.map((item, index) => slots.item({ item, index }))),
} }))

clientTemplate(MessagesTrashView, 'src/views/messages/MessagesTrashView.vue')
clientTemplate(MessageTrashActions, 'src/views/messages/MessageTrashActions.vue')
clientTemplate(MessageListItem, 'src/views/messages/MessageListItem.vue')
clientTemplate(ListTopBar, 'src/components/ListTopBar.vue')
clientTemplate(DeleteConfirmPopup, 'src/components/base/DeleteConfirmPopup.vue')

const message = { id: 'mms_8', address: 'Example', body: 'First message', sentAt: '2026-12-01', attachments: [] }
const result = (sms = [message], smsCount = sms.length) => ({ data: { sms, smsCount } })
function renderTrash() {
  const visible = ref(true)
  const view = renderView({
    setup: () => () => h(KeepAlive, null, { default: () => visible.value ? h(MessagesTrashView) : h('div') }),
  }, {}, {
    VCheckbox: { render: () => h('input') },
    AllCheckedAlert: () => null,
    VIconButton: { render: () => h('button') },
    DeleteConfirmPopup,
    VDropdownMenu: { props: ['modelValue'], setup: (props, { slots }) => () => props.modelValue ? h('div', slots.default?.()) : null },
    VOutlinedButton: { setup: (_, { slots }) => () => h('button', slots.default?.()) },
    VFilledButton: { setup: (_, { slots }) => () => h('button', slots.default?.()) },
  })
  const button = (name: string) => nodes(view.root).find(node =>
    node.tag === 'button' && (node.props['aria-label'] === name || content(node) === name))
  const boxes = () => nodes(view.root).filter(node => node.tag === 'input')
  return { ...view, button, visible, boxes }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
  app.value.access = ['SMS']
  vi.clearAllMocks()
  state.list.mockReset().mockResolvedValue(result())
  state.mutate.mockReset().mockResolvedValue({ data: { restoreSms: { affectedCount: 1 } } })
})
afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('restores only the selected trashed message and refreshes counts and the list', async () => {
  const view = renderTrash()
  try {
    await flush()
    expect(state.list.mock.calls[0]![2]).toEqual({ query: 'trash:true', offset: 0, limit: 50 })
    expect(content(view.root)).toContain('First message')
    expect(view.button('permanent_delete')).toBeUndefined()
    state.list.mockResolvedValue(result([]))
    click(view.button('restore')!)
    await flush()
    expect(state.mutate).toHaveBeenCalledWith(restoreSmsGQL, { query: 'trash:true ids:mms_8' }, { dedupe: false })
    expect(state.counts).toHaveBeenCalledWith(true)
    expect(content(view.root)).toContain('Empty')
  } finally { view.unmount() }
})

it('requires ADB and confirmation for deletion and keeps the message after failure', async () => {
  const view = renderTrash()
  try {
    app.value.access.push('ADB')
    await flush()
    click(view.button('permanent_delete')!)
    await flush()
    click(view.button('cancel')!)
    await flush()
    expect(state.mutate).not.toHaveBeenCalled()
    state.mutate.mockResolvedValueOnce({ errors: [{ message: 'Denied' }] })
    click(view.button('permanent_delete')!)
    await flush()
    click(view.button('confirm')!)
    await flush()
    expect(state.mutate).toHaveBeenCalledExactlyOnceWith(deleteSmsGQL, { query: 'trash:true ids:mms_8' }, { dedupe: false })
    expect(showActionError).toHaveBeenCalledOnce()
    expect(content(view.root)).toContain('First message')
    state.mutate.mockResolvedValueOnce({ data: { deleteSms: { affectedCount: 1 } } })
    state.list.mockResolvedValue(result([]))
    click(view.button('permanent_delete')!)
    await flush()
    click(view.button('confirm')!)
    await flush()
    expect(content(view.root)).toContain('Empty')
  } finally { view.unmount() }
})

it('loads more, refreshes on push and reconnect, and ignores late results after leaving', async () => {
  state.list.mockResolvedValueOnce(result([message], 2))
  const view = renderTrash()
  try {
    await flush()
    await vi.advanceTimersByTimeAsync(10000)
    expect(state.list).toHaveBeenCalledTimes(1)
    state.list.mockResolvedValueOnce(result([{ ...message, id: '9', body: 'Older' }], 2))
    fire(nodes(view.root).find(node => node.tag === 'section')!, 'onTobottom', {})
    await flush()
    expect(state.list.mock.calls[1]![2].offset).toBe(1)
    expect(content(view.root)).toContain('Older')
    state.listeners.get('smsChanged')!()
    await vi.advanceTimersByTimeAsync(500)
    expect(state.list).toHaveBeenCalledTimes(3)
    let finish!: (value: ReturnType<typeof result>) => void
    state.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    state.listeners.get('attached')!()
    expect(state.list).toHaveBeenCalledTimes(4)
    state.listeners.get('smsChanged')!()
    view.visible.value = false
    await flush()
    expect(state.listeners.size).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.list).toHaveBeenCalledTimes(4)
    view.visible.value = true
    await flush()
    finish(result([]))
    await flush()
    expect(state.list).toHaveBeenCalledTimes(5)
    expect(content(view.root)).toContain('First message')
  } finally { view.unmount() }
  expect(state.listeners.size).toBe(0)
})

const messages = [message, { ...message, id: '9' }, { ...message, id: '10' }, { ...message, id: '11' }]

it('restores a Shift range in one request and clears selection on success', async () => {
  state.list.mockResolvedValue(result(messages))
  const view = renderTrash()
  try {
    await flush()
    click(view.boxes()[1]!)
    await flush()
    fire(view.boxes()[3]!, 'onClick', { shiftKey: true, stopPropagation() {} })
    await flush()
    expect(view.boxes().slice(1).map(box => box.props.checked)).toEqual([true, true, true, false])
    expect(content(view.root)).toContain('x_selected')
    expect(view.button('permanent_delete')).toBeUndefined()
    state.list.mockResolvedValue(result(messages.slice(3)))
    click(view.button('restore')!)
    await flush()
    expect(state.mutate).toHaveBeenCalledExactlyOnceWith(restoreSmsGQL, { query: 'trash:true ids:mms_8,9,10' }, { dedupe: false })
    expect(state.counts).toHaveBeenCalledExactlyOnceWith(true)
    expect(content(view.root)).not.toContain('x_selected')
  } finally { view.unmount() }
})

it('confirms only loaded IDs, retains them after failure and clears them on leaving', async () => {
  app.value.access.push('ADB')
  state.list.mockResolvedValue(result(messages.slice(0, 2), 80))
  const view = renderTrash()
  try {
    await flush()
    fire(view.boxes()[0]!, 'onChange', { target: { checked: true } })
    await flush()
    click(view.button('permanent_delete')!)
    await flush()
    expect(state.mutate).not.toHaveBeenCalled()
    state.mutate.mockResolvedValueOnce({ errors: [{ message: 'Denied' }] })
    click(view.button('confirm')!)
    await flush()
    expect(state.mutate).toHaveBeenCalledExactlyOnceWith(deleteSmsGQL, { query: 'trash:true ids:mms_8,9' }, { dedupe: false })
    expect(view.boxes().every(box => box.props.checked)).toBe(true)
    expect(state.counts).not.toHaveBeenCalled()
    view.visible.value = false
    await flush()
    view.visible.value = true
    await flush()
    expect(content(view.root)).not.toContain('x_selected')
  } finally { view.unmount() }
})

it('permanently deletes a noncontiguous selection once and refreshes the remaining messages', async () => {
  app.value.access.push('ADB')
  state.list.mockResolvedValue(result(messages))
  const view = renderTrash()
  try {
    await flush()
    click(view.boxes()[1]!)
    click(view.boxes()[3]!)
    await flush()
    click(view.button('permanent_delete')!)
    await flush()
    expect(state.mutate).not.toHaveBeenCalled()
    state.mutate.mockResolvedValueOnce({ data: { deleteSms: { affectedCount: 2 } } })
    state.list.mockResolvedValue(result(messages.filter((_, index) => index % 2 === 1)))
    click(view.button('confirm')!)
    await flush()
    expect(state.mutate).toHaveBeenCalledExactlyOnceWith(deleteSmsGQL, { query: 'trash:true ids:mms_8,10' }, { dedupe: false })
    expect(state.counts).toHaveBeenCalledExactlyOnceWith(true)
    expect(view.boxes()).toHaveLength(3)
    expect(content(view.root)).not.toContain('x_selected')
  } finally { view.unmount() }
})
