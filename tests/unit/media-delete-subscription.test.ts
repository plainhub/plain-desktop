import { afterEach, expect, it, vi } from 'vitest'
import { useDeleteMedia } from '@/hooks/media'
import { useAppSocket } from '@/hooks/app-socket'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { subscriptionOperations } from '@/lib/api/subscription-operations'
import type { SubscriptionCallbacks } from '@/lib/api/subscription-connection'

const fixture = vi.hoisted(() => ({
  fetch: vi.fn(), mounted: [] as (() => void)[], unmounted: [] as (() => void)[],
  phone: vi.fn(), callbacks: undefined as SubscriptionCallbacks | undefined,
  operations: [] as Array<{type: string, id: string}>,
}))
vi.mock('vue', async original => ({
  ...await original<typeof import('vue')>(),
  onMounted: (fn: () => void) => fixture.mounted.push(fn),
  onUnmounted: (fn: () => void) => fixture.unmounted.push(fn),
}))
vi.mock('vue-router', () => ({ useRoute: () => ({ name: 'home' }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: fixture.fetch }))
vi.mock('@/lib/api/subscription-connection', () => ({
  openSubscriptionConnection: (callbacks: SubscriptionCallbacks) => {
    fixture.callbacks = callbacks
    return { send: (operation: {type: string, id: string}) => fixture.operations.push(operation), close: () => {} }
  },
}))
vi.mock('@/plugins/tapphone', () => ({ default: fixture.phone }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/components/DirectoryPickerModal.vue', () => ({ default: {} }))
vi.mock('@/components/modal', () => ({ promptModal: vi.fn() }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/lib/theme', () => ({ changeColor: vi.fn(), getCurrentMode: vi.fn() }))

afterEach(() => {
  graphqlSubscriptions.stop()
  fixture.unmounted.forEach(unmount => unmount())
  fixture.mounted.length = 0
  fixture.unmounted.length = 0
  fixture.operations.length = 0
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each(['error', 'complete', 'disconnect'])('releases a photo delete when the result stream ends via %s', async stop => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { title: '' })
  vi.stubGlobal('window', { matchMedia: () => ({ addEventListener: vi.fn() }) })
  vi.stubGlobal('__IS_TAURI__', false)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  fixture.fetch.mockResolvedValue({
    data: { deleteMediaItems: { affectedCount: 0, confirmationId: 'fixture-confirmation' } },
  })
  useAppSocket()
  fixture.mounted.forEach(mount => mount())
  graphqlSubscriptions.setOperations(subscriptionOperations.filter(operation => operation.field === 'actionFinished'))
  graphqlSubscriptions.start()
  fixture.callbacks!.opened()

  const { remove } = useDeleteMedia()
  let finished: boolean | undefined
  const first = remove('IMAGE', 'ids:fixture-photo').then(result => { finished = result })
  await vi.advanceTimersByTimeAsync(0)
  expect(fixture.phone).toHaveBeenCalledWith('confirm_media_delete_on_iphone')

  const firstOperation = fixture.operations.find(operation => operation.type === 'subscribe')!.id
  if (stop === 'disconnect') {
    fixture.callbacks!.dropped(new Error('fixture transport disconnected'))
  } else {
    fixture.callbacks!.message({
      type: stop, id: firstOperation, payload: [{ message: 'fixture subscription terminated' }],
    })
  }
  await vi.advanceTimersByTimeAsync(0)
  expect(finished).toBe(false)
  await first
  fixture.fetch.mockResolvedValueOnce({
    data: { deleteMediaItems: { affectedCount: 1, confirmationId: null } },
  })
  expect(await remove('IMAGE', 'ids:fixture-next-file')).toBe(true)
  expect(fixture.fetch).toHaveBeenCalledTimes(2)
})
