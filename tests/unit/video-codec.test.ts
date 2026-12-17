import { afterEach, expect, it, vi } from 'vitest'
import { VideoPipeline } from '@/lib/video-stream/video-codec'

afterEach(() => vi.unstubAllGlobals())

it('discards queued frames and waits for one fresh keyframe after overload', () => {
  const decode = vi.fn()
  const reset = vi.fn()
  const request = vi.fn()
  let queued = 5
  vi.stubGlobal('VideoDecoder', class {
    state = 'configured'
    configure() {}
    close() {}
    decode = decode
    reset = reset
    get decodeQueueSize() { return queued }
  })
  vi.stubGlobal('EncodedVideoChunk', class {
    constructor(init: EncodedVideoChunkInit) { Object.assign(this, init) }
  })
  const video = new VideoPipeline()
  const config = new Uint8Array([0, 0, 0, 1, 0x67, 66, 0, 31])
  video.setOnRequestKeyFrame(request)
  video.configure(config)
  const send = (frameId: number, isKeyFrame = false) => video.decode({
    frameId, timestamp: frameId, isKeyFrame, isAudio: false, isConfig: false, data: new Uint8Array([frameId]),
  })
  send(1, true)
  send(2)
  queued = 6
  send(3)
  queued = 0
  send(4)
  send(5)
  expect(request).toHaveBeenCalledOnce()
  expect(reset).toHaveBeenCalledOnce()
  expect(decode).toHaveBeenCalledTimes(2)
  send(6, true)
  expect(decode).toHaveBeenLastCalledWith(expect.objectContaining({ data: new Uint8Array([...config, 6]) }))
  send(7)
  send(9)
  send(10)
  expect(request).toHaveBeenCalledTimes(2)
  queued = 6
  send(11, true)
  expect(request).toHaveBeenCalledTimes(2)
  expect(decode.mock.calls.map(([chunk]) => chunk.timestamp)).toEqual([1, 2, 6, 7, 11])
})
