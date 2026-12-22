import { afterEach, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import { useVideoRecording } from '@/lib/video-stream/recording'
import { useVideoStreamMedia } from '@/lib/video-stream/media'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/file', () => ({ download: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('requests fullscreen on the camera container with its controls', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('document', { fullscreenElement: null })
  const studio = { requestFullscreen: vi.fn() }
  const video = { requestFullscreen: vi.fn() }
  const canvas = { closest: () => video } as unknown as HTMLCanvasElement
  const media = useVideoStreamMedia(shallowRef(canvas), ref(), shallowRef(studio as unknown as HTMLElement))
  await media.toggleFullscreen()
  expect(studio.requestFullscreen).toHaveBeenCalledOnce()
  expect(video.requestFullscreen).not.toHaveBeenCalled()
})

it('excludes paused time and stops the same recorder even while paused', () => {
  vi.useFakeTimers()
  const pause = vi.fn()
  const resume = vi.fn()
  const stop = vi.fn()
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported = () => true
    start = vi.fn()
    pause = pause
    resume = resume
    stop = stop
  })
  const captureStream = vi.fn(() => ({ getTracks: () => [] }))
  const canvas = { width: 100, height: 100, captureStream } as unknown as HTMLCanvasElement
  const view = useVideoRecording(shallowRef(canvas))
  view.toggleRecording()
  vi.advanceTimersByTime(1500)
  view.togglePause()
  expect(pause).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(5000)
  expect(view.recordingTime.value).toBe('00:01')
  expect(view.recording.value).toBe(true)
  view.togglePause()
  expect(resume).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1500)
  expect(view.recordingTime.value).toBe('00:03')
  view.togglePause()
  view.stopRecording()
  expect(stop).toHaveBeenCalledOnce()
  expect(view.recording.value).toBe(false)
  expect(view.paused.value).toBe(false)
  expect(captureStream).toHaveBeenCalledOnce()
})
