import { afterEach, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({ callbacks: null as any, send: vi.fn(), close: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/api/subscription-connection', () => ({ openSubscriptionConnection: (callbacks: unknown) => {
  mock.callbacks = callbacks
  return { send: mock.send, close: mock.close }
} }))
import { SubscriptionClient } from '@/lib/api/subscription-client'
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })
it('does not reattach existing consumers when another operation starts on the same connection', () => {
  const client = new SubscriptionClient()
  client.setOperations([
    { field: 'contentChanged', document: 'subscription { contentChanged }', access: [] },
    { field: 'mediaUpdated', document: 'subscription { mediaUpdated { types } }', access: [] },
  ])
  const attached = vi.fn()
  client.onAttached(attached)
  client.subscribe('contentChanged', vi.fn())
  client.start()
  mock.callbacks.opened()
  const first = mock.send.mock.calls.at(-1)![0]
  mock.callbacks.message({ id: first.id, type: 'next', payload: { extensions: { subscriptionReady: true } } })
  expect(attached).toHaveBeenCalledTimes(1)
  client.subscribe('mediaUpdated', vi.fn())
  const second = mock.send.mock.calls.at(-1)![0]
  mock.callbacks.message({ id: second.id, type: 'next', payload: { extensions: { subscriptionReady: true } } })
  expect(attached).toHaveBeenCalledTimes(1)
  client.stop()
})
it('resynchronizes only the lagged operation and preserves the socket and other consumers', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const client = new SubscriptionClient()
  client.setOperations([
    { field: 'contentChanged', document: 'subscription { contentChanged }', access: [] },
    { field: 'mediaUpdated', document: 'subscription { mediaUpdated { types } }', access: [] },
  ])
  const content = vi.fn(), media = vi.fn(), attached = vi.fn(), status = vi.fn()
  client.subscribe('contentChanged', content)
  const stopMedia = client.subscribe('mediaUpdated', media)
  client.onAttached(attached)
  client.onConnectionChange(status)
  client.start()
  mock.callbacks.opened()
  const [first, second] = mock.send.mock.calls.map(([message]) => message)
  mock.callbacks.message({ id: first.id, type: 'next', payload: { extensions: { subscriptionReady: true } } })
  mock.callbacks.message({ id: second.id, type: 'next', payload: { extensions: { subscriptionReady: true } } })
  mock.callbacks.message({ id: second.id, type: 'error', payload: [{ message: 'RESYNC_REQUIRED', extensions: { code: 'RESYNC_REQUIRED' } }] })
  expect(mock.close).not.toHaveBeenCalled()
  const replacement = mock.send.mock.calls.at(-1)![0]
  expect(replacement.type).toBe('subscribe')
  expect(replacement.id).not.toBe(second.id)
  expect(replacement.payload.query).toBe(second.payload.query)
  mock.callbacks.message({ id: second.id, type: 'next', payload: { data: { mediaUpdated: { types: ['AUDIO'] } } } })
  expect(media).not.toHaveBeenCalled()
  mock.callbacks.message({ id: first.id, type: 'next', payload: { data: { contentChanged: true } } })
  expect(content).toHaveBeenCalledWith(true)
  mock.callbacks.message({ id: replacement.id, type: 'next', payload: { extensions: { subscriptionReady: true } } })
  expect(attached).toHaveBeenCalledTimes(2)
  stopMedia()
  expect(mock.send.mock.calls.at(-1)![0]).toEqual({ id: replacement.id, type: 'complete' })
  expect(status.mock.calls).toEqual([[true]])
  client.stop()
})

it('shares the current task snapshot only within the active subscription and resets it on reattachment', () => {
  const client = new SubscriptionClient()
  client.setOperations([{ field: 'fileTasksChanged', document: 'subscription { fileTasksChanged { id } }', access: ['FILES'] }])
  const ready = vi.fn()
  const stop = client.subscribe('fileTasksChanged', vi.fn(), undefined, ready)
  client.start()
  mock.callbacks.opened()
  const { id } = mock.send.mock.calls[0]![0]
  const attach = () => mock.callbacks.message({ id, type: 'next', payload: { extensions: { subscriptionReady: true } } })
  attach()
  mock.callbacks.message({ id, type: 'next', payload: { data: { fileTasksChanged: [{ id: 'first' }] } } })
  const joined = vi.fn()
  const leave = client.subscribe('fileTasksChanged', joined)
  expect(joined).toHaveBeenCalledExactlyOnceWith([{ id: 'first' }])
  expect(mock.send).toHaveBeenCalledTimes(1)
  attach()
  expect(ready).toHaveBeenCalledTimes(2)
  const next = vi.fn()
  const release = client.subscribe('fileTasksChanged', next)
  expect(next).not.toHaveBeenCalled()
  mock.callbacks.message({ id, type: 'next', payload: { data: { fileTasksChanged: [] } } })
  expect(next).toHaveBeenCalledExactlyOnceWith([])
  stop()
  leave()
  release()
  const active = vi.fn()
  client.subscribe('fileTasksChanged', active)
  expect(active).not.toHaveBeenCalled()
  client.stop()
})
