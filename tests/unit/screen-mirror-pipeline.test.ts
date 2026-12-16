import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ configure: vi.fn(), close: vi.fn(), fetch: vi.fn(), rendered: vi.fn(), start: vi.fn(), stop: vi.fn(), playback: vi.fn() }))
vi.mock('@/lib/mirror-codec-video', () => ({ ScreenMirrorVideoPipeline: class {
  attach() {}
  configure = mock.configure
  close = mock.close
  setOnError() {}
  setOnRequestKeyFrame() {}
  setOnFirstFrameRendered = mock.rendered
  requestIdr() {}
} }))
vi.mock('@/lib/mirror-codec-audio', () => ({ ScreenMirrorAudioPipeline: class { attach() {} close() {} prepare() {} isEnabled() { return false } } }))
vi.mock('@/lib/mirror-codec-support', () => ({ isVideoDecodeSupported: () => true, isAudioDecodeSupported: () => true, webCodecsMissing: () => '' }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: mock.fetch }))
vi.mock('@/lib/api/query', () => ({ screenMirrorVideoCodecGQL: 'codec', requestScreenMirrorKeyFrameGQL: 'keyframe' }))
import { useScreenMirrorPipeline } from '../../src/views/screen-mirror/screen-mirror-pipeline'

beforeEach(() => vi.clearAllMocks())
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it.each([false, true])('ignores a pending codec request after cleanup (reject=%s)', async (reject) => {
  let resolve!: (value: unknown) => void
  let fail!: (reason: Error) => void
  mock.fetch.mockImplementationOnce(() => new Promise((yes, no) => { resolve = yes; fail = no }))
  const disconnected = vi.fn()
  const off = vi.fn()
  const scope = effectScope()
  const pipeline = scope.run(() => useScreenMirrorPipeline(ref({} as HTMLCanvasElement), ref(), vi.fn(), disconnected, off))!
  const pending = pipeline.connect()
  pipeline.cleanup()
  if (reject) fail(new Error('closed session'))
  else resolve({ data: { screenMirrorVideoCodec: { annexB: 'AQID' } } })
  await pending
  expect(mock.configure).not.toHaveBeenCalled()
  expect(disconnected).not.toHaveBeenCalled()
  expect(off).not.toHaveBeenCalled()
  mock.fetch.mockResolvedValueOnce({ data: { screenMirrorVideoCodec: { annexB: 'AQID' } } }).mockResolvedValueOnce({ data: {} })
  await pipeline.connect()
  expect(mock.configure).toHaveBeenCalledExactlyOnceWith(new Uint8Array([1, 2, 3]))
  scope.stop()
})

vi.mock('@/views/screen-mirror/native-mirror-surface', () => ({ NativeMirrorSurface: class {
  start = mock.start
  close = mock.stop
  playback = mock.playback
} }))

it.each([true, false])('switches to a single canvas decoder for capture or native failure (capture=%s)', async capture => {
  vi.stubGlobal('__IS_TAURI__', true)
  mock.fetch.mockResolvedValueOnce({ data: { screenMirrorVideoCodec: { annexB: 'AQID' } } })
  if (capture) mock.start.mockResolvedValueOnce(undefined)
  else mock.start.mockRejectedValueOnce(new Error('unsupported'))
  mock.stop.mockResolvedValue(undefined)
  const scope = effectScope()
  const disconnected = vi.fn()
  const pipeline = scope.run(() => useScreenMirrorPipeline(ref({} as HTMLCanvasElement), ref(), vi.fn(), disconnected, vi.fn()))!
  await pipeline.connect({ surface: vi.fn(), send: vi.fn(), close: vi.fn() })
  expect(mock.start).toHaveBeenCalledOnce()
  const screenshot = vi.fn()
  if (capture) {
    expect(mock.configure).not.toHaveBeenCalled()
    pipeline.withCanvas(screenshot)
    pipeline.withCanvas(screenshot)
  }
  await vi.waitFor(() => expect(mock.configure).toHaveBeenCalledOnce())
  expect(mock.stop).toHaveBeenCalledOnce()
  expect(screenshot).not.toHaveBeenCalled()
  mock.rendered.mock.calls[0][0]()
  expect(screenshot).toHaveBeenCalledTimes(Number(capture))
  mock.start.mockResolvedValue(undefined)
  pipeline.resumeNative()
  expect(mock.start).toHaveBeenCalledTimes(capture ? 2 : 1)
  expect(disconnected).not.toHaveBeenCalled()
  scope.stop()
})

it('keeps a paused native surface while the phone rotates and starts only the latest config on resume', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  mock.fetch.mockResolvedValueOnce({ data: { screenMirrorVideoCodec: { annexB: 'AQID' } } })
  mock.start.mockResolvedValue(undefined)
  mock.stop.mockResolvedValue(undefined)
  const scope = effectScope()
  const pipeline = scope.run(() => useScreenMirrorPipeline(ref({} as HTMLCanvasElement), ref(), vi.fn(), vi.fn(), vi.fn()))!
  await pipeline.connect({ surface: vi.fn(), send: vi.fn(), close: vi.fn() })
  pipeline.togglePlay()
  pipeline.handleConfig({ annexB: 'BAUG' })
  pipeline.handleConfig({ annexB: 'BwgJ' })
  expect(mock.start).toHaveBeenCalledOnce()
  expect(mock.stop).not.toHaveBeenCalled()
  pipeline.togglePlay()
  expect(mock.start).toHaveBeenCalledTimes(2)
  expect(mock.start).toHaveBeenLastCalledWith(new Uint8Array([7, 8, 9]))
  scope.stop()
  expect(mock.stop).toHaveBeenCalledOnce()
})

it.each([true, false])('uses in-band camera parameters and camera key requests (desktop=%s)', async desktop => {
  vi.stubGlobal('__IS_TAURI__', desktop)
  mock.start.mockResolvedValue(undefined)
  mock.stop.mockResolvedValue(undefined)
  const scope = effectScope()
  const request = vi.fn().mockResolvedValue(true)
  const pipeline = scope.run(() => useScreenMirrorPipeline(ref({} as HTMLCanvasElement), ref(), vi.fn(), vi.fn(), vi.fn(), request))!
  const config = new Uint8Array([1, 2, 3])
  await pipeline.connect(desktop ? {} as never : null, config)
  expect(mock.fetch).not.toHaveBeenCalled()
  if (desktop) {
    expect(mock.start).toHaveBeenCalledWith(config)
    expect(request).toHaveBeenCalledOnce()
    expect(mock.configure).not.toHaveBeenCalled()
  } else {
    expect(mock.configure).toHaveBeenCalledWith(config)
    expect(request).not.toHaveBeenCalled()
  }
  scope.stop()
})
