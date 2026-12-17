import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRenderer, ref } from 'vue'
import { GqlError } from '@/lib/api/gql-error'
import { useCamera } from '@/views/camera/use-camera'

const { start, connect, camera } = vi.hoisted(() => ({
  start: vi.fn(),
  connect: vi.fn(),
  camera: { access: ['HARDWARE_CAMERA'], capabilities: ['HARDWARE_CAMERA'] },
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/data', () => ({ Capability: { HARDWARE_CAMERA: 'HARDWARE_CAMERA' } }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: camera }) }))
vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: vi.fn() }))
vi.mock('@/lib/api/hardware', () => ({ startHardware: start, stopHardware: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/video-stream/codec-support', () => ({ isVideoDecodeSupported: () => true }))
vi.mock('@/lib/video-stream/pipeline', () => ({ useVideoStreamPipeline: () => ({ cleanup: vi.fn() }) }))
vi.mock('@/lib/video-stream/socket', () => ({ VideoStreamSocket: class {
  connect = connect
  disconnect = vi.fn()
} }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))

let unmount: (() => void) | undefined
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('window', new EventTarget())
  camera.access = ['HARDWARE_CAMERA']
  start.mockReset()
  connect.mockReset()
})
afterEach(() => {
  unmount?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mount() {
  let view!: ReturnType<typeof useCamera>
  const renderer = createRenderer({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  const app = renderer.createApp({ setup() {
    view = useCamera(ref(), vi.fn())
    return () => null
  } })
  app.mount({})
  unmount = () => app.unmount()
  return view
}

it('reports an occupied camera and clears the error on retry', async () => {
  start
    .mockRejectedValueOnce(GqlError.fromGraphql({ message: 'Hardware is already in use' }))
    .mockResolvedValueOnce({ id: 'camera-2' })
  const view = mount()
  await vi.advanceTimersByTimeAsync(0)
  expect(view.failure.value).toBe('inUse')
  expect(connect).not.toHaveBeenCalled()
  view.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(view.failure.value).toBeUndefined()
  expect(connect).toHaveBeenCalledExactlyOnceWith('camera-2')
})

it('keeps other startup errors separate from occupied camera errors', async () => {
  start.mockRejectedValueOnce(GqlError.fromGraphql({ message: 'Hardware is unavailable' }))
  const view = mount()
  await vi.advanceTimersByTimeAsync(0)
  expect(view.failure.value).toBe('start')
  expect(connect).not.toHaveBeenCalled()
})

it('keeps the existing stream timeout separate', async () => {
  start.mockResolvedValueOnce({ id: 'camera-1' })
  const view = mount()
  await vi.advanceTimersByTimeAsync(15000)
  expect(view.failure.value).toBe('stream')
})

it('preserves the existing error after server-side permission rejection', async () => {
  start.mockRejectedValueOnce(GqlError.fromGraphql({ message: 'No permission', extensions: { code: 'NO_PERMISSION' } }))
  const view = mount()
  await vi.advanceTimersByTimeAsync(0)
  expect(view.failure.value).toBe('stream')
})

it('does not start the camera when access is absent', async () => {
  camera.access = []
  const view = mount()
  await vi.advanceTimersByTimeAsync(0)
  expect(view.allowed.value).toBe(false)
  expect(view.failure.value).toBeUndefined()
  expect(start).not.toHaveBeenCalled()
})

it('does not treat a transport error with the same text as a busy camera', async () => {
  start.mockRejectedValueOnce(new Error('Hardware is already in use'))
  const view = mount()
  await vi.advanceTimersByTimeAsync(0)
  expect(view.failure.value).toBe('start')
})

it('preserves the existing error if a granted session fails to connect', async () => {
  start.mockResolvedValueOnce({ id: 'camera-1' })
  connect.mockImplementationOnce(() => { throw new Error('Hardware is already in use') })
  const view = mount()
  await vi.advanceTimersByTimeAsync(0)
  expect(view.failure.value).toBe('stream')
})
