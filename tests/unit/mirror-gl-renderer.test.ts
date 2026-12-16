import { afterEach, expect, it, vi } from 'vitest'
import { MirrorGLRenderer } from '../../src/lib/mirror-gl-renderer'

afterEach(() => vi.unstubAllGlobals())

it.each([
  [true, 'Macintosh', '2d'],
  [false, 'Macintosh', 'webgl2'],
  [true, 'Windows NT', 'webgl2'],
] as const)('chooses the renderer for desktop=%s on %s', (desktop, userAgent, preferred) => {
  vi.stubGlobal('__IS_TAURI__', desktop)
  vi.stubGlobal('navigator', { userAgent })
  vi.stubGlobal('ResizeObserver', class { disconnect() {} })
  const drawImage = vi.fn()
  const getContext = vi.fn((kind: string) => kind === '2d' ? { drawImage } : null)
  const renderer = new MirrorGLRenderer()
  expect(renderer.attach({ getContext } as unknown as HTMLCanvasElement)).toBe(true)
  expect(getContext.mock.calls[0][0]).toBe(preferred)
  const frame = { displayWidth: 720, displayHeight: 1280, close: vi.fn() }
  renderer.renderFrame(frame as unknown as VideoFrame)
  expect(drawImage).toHaveBeenCalledWith(frame, 0, 0, 720, 1280)
  expect(frame.close).toHaveBeenCalledOnce()
  renderer.close()
})
