import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ScreenMirrorVideoPipeline } from '../../src/lib/mirror-codec-video'

const render = vi.hoisted(() => vi.fn())
vi.mock('@/lib/mirror-gl-renderer', () => ({
  MirrorGLRenderer: class { renderFrame = render; close() {} },
}))

let now = 0
const decoders: Decoder[] = []
class Decoder {
  state = 'configured'
  decodeQueueSize = 0
  decode = vi.fn()
  configure = vi.fn()
  close() { this.state = 'closed' }
  constructor(public callbacks: VideoDecoderInit) { decoders.push(this) }
  output(timestamp: number) {
    const frame = { timestamp, close: vi.fn() }
    this.callbacks.output(frame as unknown as VideoFrame)
    return frame
  }
}

const config = new Uint8Array([0, 0, 0, 1, 0x67, 66, 0, 31])
function packet(frameId: number, isKeyFrame = false) {
  return { frameId, timestamp: frameId * 16000, isKeyFrame, isAudio: false, isConfig: false, data: new Uint8Array([1, frameId]) }
}

beforeEach(() => {
  render.mockClear()
  decoders.length = 0
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('VideoDecoder', Decoder)
  vi.stubGlobal('EncodedVideoChunk', class { constructor(data: object) { Object.assign(this, data) } })
})

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('decodes every reference and draws only the latest pending output during a burst', () => {
  const video = new ScreenMirrorVideoPipeline()
  video.configure(config)
  video.decode(packet(0, true))
  decoders[0].output(0)
  for (let i = 1; i <= 5; i++) video.decode(packet(i))
  const superseded = [1, 2, 3, 4].map(i => decoders[0].output(i * 16000))
  const latest = decoders[0].output(80000)
  for (const frame of superseded) expect(frame.close).toHaveBeenCalledOnce()
  expect(requestAnimationFrame).toHaveBeenCalledOnce()
  expect(cancelAnimationFrame).toHaveBeenCalledOnce()
  expect(decoders[0].decode).toHaveBeenCalledTimes(6)
  expect(render).toHaveBeenCalledTimes(2)
  expect(render).toHaveBeenLastCalledWith(latest)
})

it('recovers after a gap from frame zero or decoder saturation and retries a missed IDR', () => {
  const video = new ScreenMirrorVideoPipeline()
  const request = vi.fn()
  video.setOnRequestKeyFrame(request)
  video.configure(config)
  video.decode(packet(0, true))
  video.decode(packet(2))
  video.decode(packet(3))
  expect(request).toHaveBeenCalledOnce()
  now += 401
  video.decode(packet(4))
  expect(request).toHaveBeenCalledTimes(2)
  video.decode(packet(5, true))
  decoders[0].decodeQueueSize = 6
  video.decode(packet(6))
  decoders[0].decodeQueueSize = 0
  video.decode(packet(7))
  expect(request).toHaveBeenCalledTimes(3)
  expect(decoders[0].decode).toHaveBeenCalledTimes(2)
  video.decode(packet(8, true))
  video.decode(packet(9))
  expect(decoders[0].decode).toHaveBeenCalledTimes(4)
})

it('rejects obsolete decoder output and accepts a new stream with a lower timestamp', () => {
  const video = new ScreenMirrorVideoPipeline()
  video.configure(config)
  video.decode(packet(90, true))
  decoders[0].output(1440000)
  video.close()
  video.configure(config)
  expect(decoders[0].output(1456000).close).toHaveBeenCalledOnce()
  video.decode(packet(0, true))
  video.decode(packet(1))
  decoders[1].output(16000)
  expect(render).toHaveBeenCalledTimes(2)
  expect(decoders[1].decode.mock.calls[0][0].data).toEqual(new Uint8Array([...config, 1, 0]))
})

it('paints pending output on the next refresh and releases it on teardown', () => {
  const video = new ScreenMirrorVideoPipeline()
  video.configure(config)
  video.decode(packet(0, true))
  video.decode(packet(1))
  const first = decoders[0].output(0)
  expect(render).not.toHaveBeenCalled()
  vi.mocked(requestAnimationFrame).mock.calls[0][0](16)
  expect(render).toHaveBeenCalledWith(first)
  video.decode(packet(2))
  const pending = decoders[0].output(16000)
  video.close()
  expect(pending.close).toHaveBeenCalledOnce()
  expect(cancelAnimationFrame).toHaveBeenCalledOnce()
  expect(render).toHaveBeenCalledTimes(1)
})
