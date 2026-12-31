import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useAnnotationSession } from '@/views/image-editor/composables/useAnnotationSession'
import { drawLayer } from '@/views/image-editor/utils/editor-draw-layers'
import { EditorLayerType } from '@/views/image-editor/utils/types'

const { init, render } = vi.hoisted(() => ({ init: vi.fn(), render: vi.fn() }))
vi.mock('@/views/image-editor/pixi/PixiEditorRenderer', () => ({
  PixiEditorRenderer: class {
    isReady = false
    init = init
    destroy = vi.fn()
    resize = vi.fn()
    setViewport = vi.fn()
  },
}))
vi.mock('@/views/image-editor/utils/renderer', async importOriginal => ({
  ...await importOriginal<typeof import('@/views/image-editor/utils/renderer')>(),
  renderEditorCanvas: render,
}))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('draws live screenshot annotations with the export renderer without starting WebGL', async () => {
  vi.stubGlobal('document', { hidden: true })
  const ctx = { clearRect: vi.fn() }
  const source = { width: 800, height: 600 } as HTMLCanvasElement
  const canvas = {
    getContext: vi.fn(() => ctx),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as unknown as HTMLCanvasElement
  const session = useAnnotationSession({ canvasPreview: true })
  const point = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0 } as PointerEvent)
  try {
    session.canvasRef.value = canvas
    session.source.set({ drawable: source, width: 800, height: 600 })
    await nextTick()
    await session.render.awaitPaint()
    expect(init).not.toHaveBeenCalled()
    expect(session.tools.activeLineWidth.value).toBe(8)
    session.tools.activeTool.value = 'arrow'
    session.pointer.onPointerDown(point(100,100))
    session.pointer.onPointerMove(point(300,200))
    await Promise.resolve()
    expect(render.mock.lastCall?.[1]).toBeNull()
    expect(render.mock.lastCall?.[6]).toMatchObject({ type: EditorLayerType.ARROW, x2: 300, y2: 200, lineWidth: 8 })
    expect(render.mock.lastCall?.[11]).toBe(true)
    session.pointer.onPointerUp()
    await nextTick()
    await Promise.resolve()
    expect(session.state.layers).toHaveLength(1)
    const exportCanvas = { getContext: () => ({ translate: vi.fn() }), toBlob: (callback: (blob: Blob) => void) => callback(new Blob()) }
    vi.stubGlobal('document', { hidden: true, createElement: () => exportCanvas })
    expect((await session.exportOps.renderPng()).ok).toBe(true)
    expect(render.mock.lastCall?.[11]).toBe(true)
    expect(render.mock.lastCall?.[3]).toMatchObject([{ type: EditorLayerType.ARROW, lineWidth: 8 }])
    session.tools.activeTool.value = 'mosaic'
    session.pointer.onPointerDown(point(200,200))
    session.pointer.onPointerMove(point(250,250))
    await Promise.resolve()
    expect(render.mock.lastCall?.[1]).toBe(source)
    expect(render.mock.lastCall?.[6]).toMatchObject({ type: EditorLayerType.MOSAIC })
  } finally { session.dispose() }
})


it('uses compact rounded screenshot arrows and rectangles without changing image-editor geometry', () => {
  const ctx = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    arcTo: vi.fn(), closePath: vi.fn(), stroke: vi.fn(), fill: vi.fn(), strokeRect: vi.fn(), roundRect: vi.fn() }
  const canvas = ctx as unknown as CanvasRenderingContext2D
  const arrow = { id: 'arrow', name: 'Arrow', visible: true, type: EditorLayerType.ARROW as const,
    x1: 10, y1: 20, x2: 30, y2: 20, color: '#ef4444', lineWidth: 8, rotation: 0 }
  drawLayer(canvas, arrow, undefined, undefined, true)
  expect(ctx.lineTo.mock.calls[0]).toEqual([19, 20])
  expect(ctx.arcTo).toHaveBeenCalledTimes(3)
  expect(ctx.arcTo.mock.calls[1]?.slice(0, 2)).toEqual([30, 20])
  expect(ctx.arcTo.mock.calls[1]?.[4]).toBeGreaterThan(0)
  ctx.arcTo.mockClear()
  drawLayer(canvas, arrow)
  expect(ctx.arcTo).not.toHaveBeenCalled()
  const rect = { id: 'rect', name: 'Rect', visible: true, type: EditorLayerType.RECT as const,
    x: 10, y: 20, w: 100, h: 50, color: '#ef4444', lineWidth: 8 }
  drawLayer(canvas, rect, undefined, undefined, true)
  expect(ctx.roundRect).toHaveBeenCalledWith(10, 20, 100, 50, 8)
  drawLayer(canvas, rect)
  expect(ctx.strokeRect).toHaveBeenCalledWith(10, 20, 100, 50)
})
