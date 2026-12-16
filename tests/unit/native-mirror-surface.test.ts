import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NativeMirrorSurface, visibleRect } from '@/views/screen-mirror/native-mirror-surface'

vi.mock('@tauri-apps/api/core', () => ({ Channel: class {} }))

const canvas = {
  isConnected: true,
  style: { removeProperty: vi.fn() },
  getBoundingClientRect: () => ({ top: 20, left: 40, width: 120, height: 240, right: 160, bottom: 260 }),
} as unknown as HTMLCanvasElement
const socket = { surface: vi.fn().mockResolvedValue(undefined), close: vi.fn(), send: vi.fn() }
const ready = vi.fn(), fallback = vi.fn(), requestKey = vi.fn()
const covers = vi.fn()
const listeners = new EventTarget()
let surface: NativeMirrorSurface
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  covers.mockReturnValue([])
  vi.stubGlobal('document', Object.assign(listeners, {
    querySelectorAll: covers,
    elementFromPoint: () => canvas,
  }))
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 200, innerHeight: 400 }))
  class Observer { observe() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', Observer)
  vi.stubGlobal('MutationObserver', Observer)
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  surface = new NativeMirrorSurface(socket, canvas, ready, requestKey, fallback)
})
afterEach(async () => {
  await surface.close()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('hides the surface under overlapping menus and outside the viewport', () => {
  expect(visibleRect(canvas)).toEqual({ x: 0.2, y: 0.05, width: 0.6, height: 0.6 })
  covers.mockReturnValueOnce([canvas])
  expect(visibleRect(canvas)).toBeNull()
  Object.assign(window, { innerHeight: 250 })
  expect(visibleRect(canvas)).toBeNull()
})

it('coalesces layout, rejects old decoders and detaches listeners on close', async () => {
  await surface.start(new Uint8Array([1]))
  const old = socket.surface.mock.calls[0][2]
  await surface.start(new Uint8Array([2]))
  const events = socket.surface.mock.calls[1][2]
  old.onmessage({ type: 'fallback' })
  events.onmessage({ type: 'keyframe' })
  expect(requestKey).toHaveBeenCalledOnce()
  events.onmessage({ type: 'ready', width: 720, height: 1280 })
  window.dispatchEvent(new Event('resize'))
  vi.advanceTimersByTime(3000)
  expect(ready).toHaveBeenCalledOnce()
  expect(fallback).not.toHaveBeenCalled()
  expect(socket.surface).toHaveBeenCalledTimes(3)
  expect(socket.surface).toHaveBeenLastCalledWith(2, { type: 'layout', sequence: 1, rect: visibleRect(canvas) })
  covers.mockReturnValue([canvas])
  listeners.dispatchEvent(new Event('transitionend'))
  vi.advanceTimersByTime(20)
  expect(socket.surface).toHaveBeenLastCalledWith(2, { type: 'layout', sequence: 2, rect: null })
  await surface.close()
  events.onmessage({ type: 'fallback' })
  expect(fallback).not.toHaveBeenCalled()
  expect(socket.surface).toHaveBeenLastCalledWith(3, { type: 'stop' })
})

it('only times out the current decoder when hardware sends no first frame', async () => {
  await surface.start(new Uint8Array([1]))
  vi.advanceTimersByTime(2000)
  await surface.start(new Uint8Array([2]))
  vi.advanceTimersByTime(1000)
  expect(fallback).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1500)
  expect(fallback).toHaveBeenCalledOnce()
})
