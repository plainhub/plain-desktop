import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ref } from 'vue'
import { useNotifications } from '@/views/notifications/notifications'

const io = vi.hoisted(() => ({
  fetch: vi.fn(), notify: vi.fn(), sound: vi.fn(), error: vi.fn(),
  events: new Map<string, (row?: unknown) => void>(),
}))
const app = ref({ access: [] as string[] })
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app, urlTokenKey: ref(null) }) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ notificationVolume: ref(1) }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: io.fetch, getGraphqlContextKey: () => 'fixture' }))
vi.mock('@/lib/api/file', () => ({ getFileUrlByPath: (_: unknown, path: string) => path }))
vi.mock('@/hooks/notification-warning', () => ({ useNotificationWarning: () => ({}) }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: io.error }))
vi.mock('@/lib/desktop-notification', () => ({ showDesktopNotification: io.notify }))
vi.mock('@/lib/notification-sound', () => ({ playNotificationSound: io.sound }))
vi.mock('@/lib/api/subscription-client', () => ({
  graphqlSubscriptions: {
    subscribe(field: string, handler: () => void, _end?: unknown, ready?: () => void) {
      io.events.set(field, handler)
      if (ready) io.events.set('ready', ready)
      return () => { io.events.delete(field); if (ready) io.events.delete('ready') }
    },
  },
}))

const first = { id: 'a', appId: 'fixture', title: 'Message' }
const second = { ...first, id: 'b' }
const snapshot = (...notifications: typeof first[]) => ({ data: { notifications } })
const renderer = createRenderer<any, any>({
  insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
})
let unmount: () => void
function mount(access = ['NOTIFICATIONS']) {
  app.value.access = access
  let panel!: ReturnType<typeof useNotifications>
  const root = renderer.createApp({ setup() { panel = useNotifications(); return () => null } })
  root.mount({})
  unmount = () => root.unmount()
  return panel
}
afterEach(() => {
  unmount()
  io.events.clear()
  vi.resetAllMocks()
})

it('waits for notification access and drops revoked data, including late responses', async () => {
  io.fetch.mockResolvedValueOnce(snapshot(first))
  const panel = mount(['CLIPBOARD'])
  await nextTick()
  expect(io.fetch).not.toHaveBeenCalled()
  app.value.access = ['NOTIFICATIONS']
  await vi.waitFor(() => expect(panel.notifications.value).toHaveLength(1))
  expect(io.fetch).toHaveBeenCalledTimes(1)
  let resolve!: (value: unknown) => void
  io.fetch.mockReturnValueOnce(new Promise(done => { resolve = done }))
  io.events.get('notificationRefreshed')!()
  panel.startReply(first.id, 0)
  app.value.access = []
  await nextTick()
  resolve(snapshot(second))
  await nextTick()
  expect(panel.notifications.value).toEqual([])
  expect(panel.replyingId.value).toBeNull()
  expect(io.events.has('notificationCreated')).toBe(false)
  expect(io.fetch).toHaveBeenCalledTimes(2)
})

it('merges duplicate IDs without repeating alerts and preserves live changes during reload', async () => {
  io.fetch.mockResolvedValueOnce(snapshot(first, first))
  const panel = mount()
  await nextTick()
  io.events.get('notificationCreated')!(first)
  expect(panel.notifications.value.map(row => row.id)).toEqual(['a'])
  expect(io.notify).not.toHaveBeenCalled()
  io.fetch.mockResolvedValueOnce(snapshot(first))
  io.events.get('notificationRefreshed')!()
  io.events.get('notificationCreated')!(second)
  io.events.get('notificationDeleted')!(first)
  await nextTick()
  expect(panel.notifications.value.map(row => row.id)).toEqual(['b'])
  expect(io.sound).toHaveBeenCalledTimes(1)
  expect(io.fetch).toHaveBeenCalledTimes(2)
})

it('keeps the reply editor open on failure and closes it on confirmed retry', async () => {
  io.fetch.mockResolvedValueOnce(snapshot(first)).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { replyNotification: true } })
  const panel = mount()
  await nextTick()
  panel.startReply('a', 0)
  await panel.sendReply('a', 'draft')
  expect(io.error).toHaveBeenCalledOnce()
  expect(panel.replyingId.value).toBe('a')
  await panel.sendReply('a', 'draft')
  expect(panel.replyingId.value).toBeNull()
})

it('preserves rows on failed clear and only removes confirmed IDs on retry', async () => {
  io.fetch.mockResolvedValueOnce(snapshot(first)).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { deleteNotifications: { affectedCount: 1 } } })
  const panel = mount()
  await nextTick()
  await panel.clearAll()
  expect(panel.notifications.value.map(row => row.id)).toEqual(['a'])
  const retry = panel.clearAll()
  io.events.get('notificationCreated')!(second)
  await retry
  expect(panel.notifications.value.map(row => row.id)).toEqual(['b'])
})

it('reconciles partial deletion from the server and refreshes after reconnect', async () => {
  io.fetch.mockResolvedValueOnce(snapshot(first, second))
    .mockResolvedValueOnce({ data: { deleteNotifications: { affectedCount: 1 } } })
    .mockResolvedValueOnce(snapshot(second)).mockResolvedValueOnce(snapshot(first))
  const panel = mount()
  await nextTick()
  await panel.clearAll()
  expect(panel.notifications.value.map(row => row.id)).toEqual(['b'])
  expect(io.fetch).toHaveBeenCalledTimes(3)
  await io.events.get('ready')!()
  expect(panel.notifications.value.map(row => row.id)).toEqual(['a'])
  expect(io.fetch).toHaveBeenCalledTimes(4)
})
