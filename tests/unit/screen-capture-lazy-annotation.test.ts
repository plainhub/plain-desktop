import { expect, it, vi } from 'vitest'
import ScreenCaptureOverlay from '@/views/screen-capture/ScreenCaptureOverlay.vue'
import ScreenCaptureToolbar from '@/views/screen-capture/ScreenCaptureToolbar.vue'
import { clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const gate = vi.hoisted(() => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  return { release, pending, started: vi.fn(), png: vi.fn(async () => ({ ok: true, value: new Blob(['png'], { type: 'image/png' }) })) }
})

vi.mock('@/views/image-editor/composables/useAnnotationSession', async importOriginal => {
  gate.started()
  await gate.pending
  return importOriginal<typeof import('@/views/image-editor/composables/useAnnotationSession')>()
})
vi.mock('@/views/image-editor/composables/useImageEditorExport', async importOriginal => ({
  ...await importOriginal<typeof import('@/views/image-editor/composables/useImageEditorExport')>(),
  renderUnannotatedCapturePng: gate.png,
}))

clientTemplate(ScreenCaptureOverlay, 'src/views/screen-capture/ScreenCaptureOverlay.vue')
clientTemplate(ScreenCaptureToolbar, 'src/views/screen-capture/ScreenCaptureToolbar.vue')

it('installs pixels and exports a quick selection before annotation import resolves, and ignores a canceled session', async () => {
  class ElementMock { closest() { return null } }
  vi.stubGlobal('Element', ElementMock)
  vi.stubGlobal('HTMLElement', ElementMock)
  vi.stubGlobal('HTMLInputElement', class {})
  vi.stubGlobal('HTMLTextAreaElement', class {})
  vi.stubGlobal('document', { hidden: true })
  let keydown!: (event: KeyboardEvent) => void
  vi.stubGlobal('window', {
    screenX: 0, screenY: 0, screen: { availWidth: 800, availHeight: 600 },
    addEventListener: (_name: string, fn: typeof keydown) => { keydown = fn },
    removeEventListener: vi.fn(),
  })
  const putImageData = vi.fn()
  const context = new Proxy({ putImageData }, { get: (target: Record<string, unknown>, key: string) => target[key] ?? (() => {}) })
  const onExport = vi.fn()
  const onCancel = vi.fn()
  const mount = () => renderView(ScreenCaptureOverlay, {
    frame: { width: 800, height: 600 }, onExport, onCancel,
  }, {}, element => {
    Object.setPrototypeOf(element, ElementMock.prototype)
    Object.assign(element, {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      getContext: () => context,
      setPointerCapture: vi.fn(), hasPointerCapture: () => false,
    })
  })
  const select = (view: ReturnType<typeof mount>) => {
    const stage = nodes(view.root).find(node => node.props['data-testid'] === 'capture-stage')!
    const event = (clientX: number, clientY: number) => ({
      clientX, clientY, pointerId: 1, button: 0, target: stage, currentTarget: stage, preventDefault() {},
    })
    fire(stage, 'onPointerdown', event(20, 30))
    fire(stage, 'onPointermove', event(200, 180))
    fire(stage, 'onPointerup', event(200, 180))
    return stage
  }
  const press = (key: string, target: unknown) => keydown({ key, target, preventDefault() {} } as KeyboardEvent)
  let view = mount()
  try {
    expect(putImageData).toHaveBeenCalledTimes(1)
    expect(gate.started).not.toHaveBeenCalled()
    const stage = select(view)
    await flush()
    await vi.waitFor(() => expect(gate.started).toHaveBeenCalledTimes(1))
    expect(nodes(view.root).find(node => node.props['data-testid'] === 'selection-chrome')).toBeDefined()
    expect(nodes(view.root).find(node => node.props['data-tool'] === 'arrow')).toBeUndefined()
    press('Enter', stage)
    await vi.waitFor(() => expect(onExport).toHaveBeenCalledWith('confirm', {
      png: expect.any(Blob), selection: { x: 20, y: 30, width: 180, height: 150 },
    }))
    expect(nodes(view.root).find(node => node.props['data-tool'] === 'arrow')).toBeUndefined()
    expect(gate.png).toHaveBeenCalledTimes(1)
    press('Escape', stage)
    await flush()
    expect(onCancel).toHaveBeenCalledTimes(1)
    const firstCanvas = nodes(view.root).find(node => node.tag === 'canvas' && String(node.props.class).includes('__annotations')) as unknown as { width?: number }
    expect(firstCanvas.width).toBeUndefined()
    view.unmount()
    view = mount()
    select(view)
    gate.release()
    await vi.waitFor(() => expect(nodes(view.root).find(node => node.props['data-tool'] === 'arrow')).toBeDefined())
    expect(firstCanvas.width).toBeUndefined()
    expect(putImageData).toHaveBeenCalledTimes(2)
  } finally {
    gate.release()
    view.unmount()
    vi.unstubAllGlobals()
  }
})
