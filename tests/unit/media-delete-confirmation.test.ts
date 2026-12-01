import { beforeEach, expect, it, vi } from 'vitest'
import { useDeleteMediaItem } from '@/hooks/media'
import type { IVideoItem } from '@/lib/interfaces'

type Completion = { confirmationId: string; success: boolean }
const fixture = vi.hoisted(() => ({
  send: vi.fn(),
  ready: vi.fn(),
  unsubscribe: vi.fn(),
  tapPhone: vi.fn(),
  emit: vi.fn(),
  complete: undefined as ((event: Completion) => void) | undefined,
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: fixture.send }))
vi.mock('@/lib/api/subscription-client', () => ({
  graphqlSubscriptions: {
    waitForField: fixture.ready,
    subscribe: (field: string, listener: (event: Completion) => void) => {
      expect(field).toBe('actionFinished')
      fixture.complete = listener
      return fixture.unsubscribe
    },
  },
}))
vi.mock('@/plugins/tapphone', () => ({ default: fixture.tapPhone }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: fixture.emit } }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/components/DirectoryPickerModal.vue', () => ({ default: {} }))
vi.mock('@/components/modal', () => ({ promptModal: vi.fn() }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))

const item = { id: 'photos:fixture/L0/001', path: 'ph://fixture/L0/001' } as IVideoItem
const receipt = { data: { deleteMediaItems: { affectedCount: 0, confirmationId: 'delete-one' } } }

beforeEach(() => {
  vi.clearAllMocks()
  fixture.complete = undefined
  fixture.ready.mockResolvedValue(true)
  fixture.send.mockResolvedValue(receipt)
})

it.each([true, false])('waits for the matching iPhone deletion outcome (success: %s)', async success => {
  const pending = useDeleteMediaItem()('VIDEO', item)
  await vi.waitFor(() => expect(fixture.tapPhone).toHaveBeenCalledWith('confirm_media_delete_on_iphone'))
  expect(fixture.ready).toHaveBeenCalledBefore(fixture.send)
  fixture.complete?.({ confirmationId: 'another-operation', success: true })
  expect(fixture.emit).not.toHaveBeenCalled()
  fixture.complete?.({ confirmationId: 'delete-one', success })
  expect(await pending).toBe(success)
  expect(fixture.tapPhone).toHaveBeenLastCalledWith('')
  expect(fixture.unsubscribe).toHaveBeenCalledOnce()
  expect(fixture.emit).toHaveBeenCalledTimes(success ? 1 : 0)
})

it('uses an iPhone deletion completion received before the HTTP receipt', async () => {
  fixture.send.mockImplementationOnce(async () => {
    fixture.complete?.({ confirmationId: 'delete-one', success: true })
    return receipt
  })
  expect(await useDeleteMediaItem()('VIDEO', item)).toBe(true)
  expect(fixture.tapPhone).not.toHaveBeenCalled()
  expect(fixture.emit).toHaveBeenCalledOnce()
})

it('does not send a photo delete if the confirmation channel is unavailable', async () => {
  fixture.ready.mockResolvedValueOnce(false)
  expect(await useDeleteMediaItem()('VIDEO', item)).toBe(false)
  expect(fixture.send).not.toHaveBeenCalled()
  expect(fixture.emit).not.toHaveBeenCalled()
})

it('keeps ordinary file deletion synchronous', async () => {
  fixture.send.mockResolvedValueOnce({ data: { deleteMediaItems: { affectedCount: 1, confirmationId: null } } })
  expect(await useDeleteMediaItem()('VIDEO', { ...item, path: '/fixture/movie.mp4' })).toBe(true)
  expect(fixture.ready).not.toHaveBeenCalled()
  expect(fixture.tapPhone).not.toHaveBeenCalled()
})
