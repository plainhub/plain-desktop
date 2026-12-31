import { afterEach, expect, it, vi } from 'vitest'
import { RenderScheduler } from '@/views/image-editor/composables/useRenderScheduler'

afterEach(() => vi.unstubAllGlobals())

it('paints changed annotation frames even when WebKit suspends animation callbacks', async () => {
  vi.stubGlobal('document', { hidden: true })
  const animationFrame = vi.fn(() => 1)
  vi.stubGlobal('requestAnimationFrame', animationFrame)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const scheduler = new RenderScheduler()
  const paint = vi.fn()
  scheduler.setRenderers(paint, vi.fn())
  scheduler.requestMain()
  scheduler.requestMain()
  await Promise.resolve()
  expect(paint).toHaveBeenCalledTimes(1)
  expect(animationFrame).not.toHaveBeenCalled()
  scheduler.requestMain()
  await Promise.resolve()
  expect(paint).toHaveBeenCalledTimes(2)
  scheduler.dispose()
})

it('recovers a pending visible frame when its window becomes hidden', async () => {
  const document = { hidden: false }
  vi.stubGlobal('document', document)
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 9))
  const cancelFrame = vi.fn()
  vi.stubGlobal('cancelAnimationFrame', cancelFrame)
  const scheduler = new RenderScheduler()
  const paint = vi.fn()
  scheduler.setRenderers(paint, vi.fn())
  scheduler.requestMain()
  expect(paint).not.toHaveBeenCalled()
  document.hidden = true
  scheduler.requestMain()
  await Promise.resolve()
  expect(cancelFrame).toHaveBeenCalledWith(9)
  expect(paint).toHaveBeenCalledTimes(1)
  scheduler.dispose()
})
