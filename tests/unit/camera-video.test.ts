import { expect, it } from 'vitest'
import { cameraConfig, extractAvc1CodecString } from '@/lib/video-stream/video-codec'

it('extracts the camera SPS and PPS without the large picture payload', () => {
  const picture = new Uint8Array([0, 0, 1, 0x67, 66, 0, 31, 0, 0, 0, 1, 0x68, 1, 0, 0, 1, 0x65, 42])
  const config = cameraConfig(picture)!
  expect(config).toEqual(new Uint8Array([0, 0, 0, 1, 0x67, 66, 0, 31, 0, 0, 0, 1, 0x68, 1]))
  expect(extractAvc1CodecString(config)).toBe('avc1.42001f')
  expect(cameraConfig(picture.subarray(7))).toBeUndefined()
  expect(cameraConfig(picture.subarray(0, 7))).toBeUndefined()
})
