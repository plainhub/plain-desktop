import { beforeEach, expect, it, vi } from 'vitest'
import { useDeleteMedia, useDeleteMediaItem } from '@/hooks/media'
import emitter from '@/plugins/eventbus'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import type { IVideoItem } from '@/lib/interfaces'

const fixture = vi.hoisted(() => ({ send: vi.fn(), tapPhone: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: fixture.send }))
vi.mock('@/plugins/tapphone', () => ({ default: fixture.tapPhone }))

vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/components/DirectoryPickerModal.vue', () => ({ default: {} }))
vi.mock('@/components/modal', () => ({ promptModal: vi.fn() }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))

const item = { id: 'photos:fixture/L0/001', path: 'ph://fixture/L0/001' } as IVideoItem
const receipt = { data: { deleteMediaItems: { affectedCount: 0, confirmationId: 'delete-one' } } }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(emitter, 'emit')
  vi.spyOn(graphqlSubscriptions, 'canReceive').mockReturnValue(true)
  fixture.send.mockResolvedValue(receipt)
})

it.each([true, false])('waits for the matching iPhone deletion outcome (success: %s)', async success => {
  const pending = useDeleteMediaItem()('VIDEO', item)
  await vi.waitFor(() => expect(fixture.tapPhone).toHaveBeenCalledWith('confirm_media_delete_on_iphone'))
  emitter.emit('media_action_finished', { confirmationId: 'another-operation', success: true })
  expect(emitter.emit).not.toHaveBeenCalledWith('media_items_actioned', expect.anything())
  emitter.emit('media_action_finished', { confirmationId: 'delete-one', success })
  expect(await pending).toBe(success)
  expect(fixture.tapPhone).toHaveBeenLastCalledWith('')
  expect(vi.mocked(emitter.emit).mock.calls.filter(([name]) => name === 'media_items_actioned')).toHaveLength(success ? 1 : 0)
})

it('uses an iPhone deletion completion received before the HTTP receipt', async () => {
  fixture.send.mockImplementationOnce(async () => {
    emitter.emit('media_action_finished', { confirmationId: 'delete-one', success: true })
    return receipt
  })
  expect(await useDeleteMediaItem()('VIDEO', item)).toBe(true)
  expect(fixture.tapPhone).not.toHaveBeenCalled()
  expect(emitter.emit).toHaveBeenCalledWith('media_items_actioned', expect.objectContaining({id: item.id}))
})

it('handles a late phone confirmation even when the selected path did not indicate PhotoKit', async () => {
  vi.useFakeTimers()
  try {
    const result = useDeleteMediaItem()('VIDEO', { ...item, path: '/fixture/movie.mp4' })
    await vi.advanceTimersByTimeAsync(180_000)
    expect(fixture.tapPhone).toHaveBeenLastCalledWith('confirm_media_delete_on_iphone')
    emitter.emit('media_action_finished', { confirmationId: 'delete-one', success: true })
    expect(await result).toBe(true)
    expect(fixture.tapPhone).toHaveBeenLastCalledWith('')
  } finally { vi.useRealTimers() }
})

it('completes from the affected count whenever the receipt has no confirmation ID', async () => {
  fixture.send.mockResolvedValueOnce({ data: { deleteMediaItems: { affectedCount: 1, confirmationId: null } } })
  expect(await useDeleteMediaItem()('VIDEO', item)).toBe(true)
  expect(fixture.tapPhone).not.toHaveBeenCalled()
})

it.each(['IMAGE', 'VIDEO'])('dispatches a query-wide %s deletion without opening or waiting for a subscription', async type => {
  const subscribe = vi.spyOn(graphqlSubscriptions, 'subscribe')
  try {
    fixture.send.mockResolvedValueOnce({ data: { deleteMediaItems: { affectedCount: 75, confirmationId: null } } })
    const removal = useDeleteMedia().remove(type, 'trash:true')
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('deleteMediaItems'), { type, query: 'trash:true' }, { dedupe: false })
    expect(await removal).toBe(true)
    expect(subscribe).not.toHaveBeenCalled()
    expect(fixture.tapPhone).not.toHaveBeenCalled()
  } finally { subscribe.mockRestore() }
})
