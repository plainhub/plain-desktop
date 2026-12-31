import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useAnnotationSession } from '@/views/image-editor/composables/useAnnotationSession'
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
    session.tools.activeTool.value = 'arrow'
    session.pointer.onPointerDown(point(100,100))
    session.pointer.onPointerMove(point(300,200))
    await Promise.resolve()
    expect(render.mock.lastCall?.[1]).toBeNull()
    expect(render.mock.lastCall?.[6]).toMatchObject({ type: EditorLayerType.ARROW, x2: 300, y2: 200 })
    session.pointer.onPointerUp()
    await nextTick()
    await Promise.resolve()
    expect(session.state.layers).toHaveLength(1)
    session.tools.activeTool.value = 'mosaic'
    session.pointer.onPointerDown(point(200,200))
    session.pointer.onPointerMove(point(250,250))
    await Promise.resolve()
    expect(render.mock.lastCall?.[1]).toBe(source)
    expect(render.mock.lastCall?.[6]).toMatchObject({ type: EditorLayerType.MOSAIC })
  } finally { session.dispose() }
})
