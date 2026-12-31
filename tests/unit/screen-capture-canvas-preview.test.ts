import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useAnnotationSession } from '@/views/image-editor/composables/useAnnotationSession'
import { drawLayer } from '@/views/image-editor/utils/editor-draw-layers'
import { getSelectionLayout } from '@/views/image-editor/utils/renderer'
import ScreenCaptureOverlay from '@/views/screen-capture/ScreenCaptureOverlay.vue'
import ScreenCaptureToolbar from '@/views/screen-capture/ScreenCaptureToolbar.vue'
import { clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'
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
  const session = useAnnotationSession()
  const point = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0 } as PointerEvent)
  try {
    session.canvasRef.value = canvas
    session.wrapRef.value = canvas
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
    session.pointer.onPointerDown(point(400,300))
    session.pointer.onPointerMove(point(450,350))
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

it.each(['rect', 'arrow', 'brush'] as const)('selects, resizes, moves and deletes a %s annotation with undo', async tool => {
  vi.stubGlobal('document', { hidden: true })
  const canvas = {
    getContext: () => ({ clearRect: vi.fn() }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as unknown as HTMLCanvasElement
  const session = useAnnotationSession()
  const point = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0 } as PointerEvent)
  try {
    session.canvasRef.value = canvas
    session.wrapRef.value = canvas
    session.source.set({ drawable: { width: 800, height: 600 } as HTMLCanvasElement, width: 800, height: 600 })
    session.tools.activeTool.value = tool
    session.pointer.onPointerDown(point(100, 100))
    session.pointer.onPointerMove(point(200, 150))
    session.pointer.onPointerMove(point(300, 200))
    session.pointer.onPointerUp()
    const original = session.state.layers[0]!
    const id = original.id
    expect(session.state.selectedLayerId.value).toBe(id)
    const { bounds, pad, cx, cy } = getSelectionLayout(original, 1)
    const x = bounds.x + bounds.w + pad, y = bounds.y + bounds.h + pad
    session.pointer.onPointerDown(point(x, y))
    session.pointer.onPointerMove(point(cx + (x - cx) * 0.5, cy + (y - cy) * 0.5))
    expect(getSelectionLayout(session.state.layers[0]!, 1).bounds.w).toBeCloseTo(bounds.w * 0.5)
    session.pointer.onPointerMove(point(cx + (x - cx) * 1.5, cy + (y - cy) * 1.5))
    session.pointer.onPointerUp()
    expect(getSelectionLayout(session.state.layers[0]!, 1).bounds.w).toBeCloseTo(bounds.w * 1.5)
    session.history.undo()
    expect(getSelectionLayout(session.state.layers[0]!, 1).bounds.w).toBe(bounds.w)
    session.pointer.onPointerDown(point(150, 125))
    session.pointer.onPointerMove(point(170, 145))
    session.pointer.onPointerUp()
    expect(getSelectionLayout(session.state.layers[0]!, 1).bounds.x).toBe(bounds.x + 20)
    expect(session.tools.activeTool.value).toBe(tool)
    session.pointer.onPointerDown(point(550, 350))
    expect(session.state.selectedLayerId.value).toBeNull()
    session.pointer.onPointerUp()
    expect(session.state.layers).toHaveLength(1)
    session.pointer.onPointerDown(point(500, 350))
    session.pointer.onPointerMove(point(550, 400))
    session.pointer.onPointerMove(point(600, 450))
    session.pointer.onPointerUp()
    expect(session.state.layers).toHaveLength(2)
    // The pointer tool still selects the earlier layer.
    session.tools.activeTool.value = 'select'
    session.pointer.onPointerDown(point(170, 145))
    session.pointer.onPointerUp()
    expect(session.state.selectedLayerId.value).toBe(id)
    session.layerOps.removeLayer(1)
    session.layerOps.removeLayer(0)
    expect(session.state.layers).toHaveLength(0)
    session.history.undo()
    expect(session.state.layers[0]!.id).toBe(id)
  } finally { session.dispose() }
})

clientTemplate(ScreenCaptureOverlay, 'src/views/screen-capture/ScreenCaptureOverlay.vue')
clientTemplate(ScreenCaptureToolbar, 'src/views/screen-capture/ScreenCaptureToolbar.vue')

it('routes annotation selection, corner resize and keyboard deletion without resizing the screenshot', async () => {
  class ElementMock { closest() { return null } }
  vi.stubGlobal('Element', ElementMock)
  vi.stubGlobal('HTMLElement', ElementMock)
  vi.stubGlobal('HTMLInputElement', class {})
  vi.stubGlobal('HTMLTextAreaElement', class {})
  vi.stubGlobal('document', { hidden: true })
  let keydown: (event: KeyboardEvent) => void
  vi.stubGlobal('window', {
    screenX: 0, screenY: 0, screen: { availWidth: 800, availHeight: 600 },
    addEventListener: (_name: string, fn: typeof keydown) => { keydown = fn },
    removeEventListener: vi.fn(),
  })
  const context = new Proxy({ measureText: (text: string) => ({ width: text.length * 10 }) }, { get: (target: Record<string, unknown>, key: string) => target[key] ?? (() => {}) })
  const view = renderView(ScreenCaptureOverlay, {
    frame: { width: 800, height: 600 },
    windows: [{ x: 100, y: 100, width: 300, height: 300 }],
    onExport: vi.fn(), onCancel: vi.fn(),
  }, {}, element => {
    Object.setPrototypeOf(element, ElementMock.prototype)
    Object.assign(element, {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      getContext: () => context,
      focus: vi.fn(), setAttribute: vi.fn(), setPointerCapture: vi.fn(), hasPointerCapture: () => false,
    })
  })
  const stage = nodes(view.root).find(node => node.props['data-testid'] === 'capture-stage')!
  const drag = async (x: number, y: number, endX: number, endY: number) => {
    const event = (clientX: number, clientY: number) => ({
      clientX, clientY, button: 0, pointerId: 1, currentTarget: stage, target: stage, preventDefault() {},
    })
    fire(stage, 'onPointerdown', event(x, y))
    fire(stage, 'onPointermove', event(endX, endY))
    fire(stage, 'onPointerup', event(endX, endY))
    await flush()
  }
  const tool = async (name: string) => {
    await vi.waitFor(() => expect(nodes(view.root).find(node => node.props['data-tool'] === name)).toBeDefined())
    nodes(view.root).find(node => node.props['data-tool'] === name)!.props.onClick()
    await flush()
  }
  const selectionStyle = () => nodes(view.root).find(node => node.props['data-testid'] === 'selection-chrome')!.props.style
  const renderedLayers = () => render.mock.lastCall?.[3]
  try {
    await flush()
    const hint = () => nodes(view.root).find(node => node.props.role === 'status')
    expect(hint()).toBeDefined()
    fire(stage, 'onPointermove', { clientX: 135, clientY: 135 })
    await flush()
    expect(hint()).toBeDefined()
    expect(nodes(view.root).filter(node => node.props['data-dimmer'])).toHaveLength(0)
    await drag(50, 50, 650, 500)
    expect(hint()).toBeUndefined()
    expect(nodes(view.root).filter(node => node.props['data-dimmer'])).toHaveLength(4)
    const region = { ...selectionStyle() }
    await tool('arrow')
    await drag(100, 100, 300, 200)
    expect(renderedLayers()).toMatchObject([{ x1: 100, y1: 100, x2: 300, y2: 200 }])
    await drag(308, 208, 362, 237)
    expect(nodes(view.root).find(node => node.props['data-tool'] === 'arrow')!.props['aria-pressed']).toBe(true)
    await tool('select')
    expect(renderedLayers()).toMatchObject([{ x1: 50, y1: 75, x2: 350, y2: 225 }])
    expect(selectionStyle()).toEqual(region)
    const preventDefault = vi.fn()
    keydown!({ key: 'Backspace', target: stage, preventDefault } as unknown as KeyboardEvent)
    await flush()
    expect(preventDefault).toHaveBeenCalled()
    expect(renderedLayers()).toHaveLength(0)
    keydown!({ key: 'z', metaKey: true, target: stage, preventDefault } as unknown as KeyboardEvent)
    await flush()
    expect(renderedLayers()).toHaveLength(1)
    expect(selectionStyle()).toEqual(region)
    await drag(200, 150, 200, 150)
    keydown!({ key: 'Delete', target: stage, preventDefault } as unknown as KeyboardEvent)
    await flush()
    expect(renderedLayers()).toHaveLength(0)
    await drag(500, 400, 530, 430)
    expect(selectionStyle()).not.toEqual(region)
    await tool('text')
    await drag(600, 430, 600, 430)
    const input = () => nodes(view.root).find(node => node.tag === 'textarea')!
    expect(input().props.style.width).toBe('180px')
    fire(input(), 'onInput', { target: { value: 'A longer annotation needs enough room to grow.' } })
    await flush()
    expect(parseFloat(input().props.style.width)).toBeGreaterThan(180)
    expect(parseFloat(input().props.style.left) + parseFloat(input().props.style.width)).toBeLessThanOrEqual(parseFloat(selectionStyle().left) + parseFloat(selectionStyle().width))
    fire(input(), 'onKeydown', { key: 'Enter', preventDefault() {}, stopPropagation() {} })
    await flush()
    expect(input()).toBeUndefined()
    expect(nodes(view.root).find(node => node.props['data-tool'] === 'text')!.props['aria-pressed']).toBe(true)
    expect(renderedLayers()).toMatchObject([{ type: EditorLayerType.TEXT, text: 'A longer annotation needs enough room to grow.' }])
  } finally { view.unmount() }
})
