import { expect, it, vi } from 'vitest'
import { CaptureSelection, windowAtPoint } from '@/views/screen-capture/selection-model'
import { createCaptureOverlaySession, type CaptureOverlayMountOptions } from '@/views/screen-capture/capture-overlay-session'
import type { CaptureFrameAvailable } from '@/views/screen-capture/capture-transport'
import ScreenCaptureToolbar from '@/views/screen-capture/ScreenCaptureToolbar.vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

const top = { x: 100, y: 100, width: 300, height: 300 }
const behind = { x: 20, y: 20, width: 500, height: 500 }

it('selects the visible topmost window with a click and preserves drag selection', () => {
  const selection = new CaptureSelection({ width: 800, height: 600 })
  expect(windowAtPoint([top, behind], { x: 130, y: 130 })).toEqual(top)
  expect(windowAtPoint([top, behind], { x: 80, y: 80 })).toEqual(behind)
  expect(windowAtPoint([top, behind], { x: 700, y: 80 })).toBeNull()
  selection.begin(1, { x: 130, y: 130 }, undefined, top)
  selection.update(1, { x: 132, y: 131 })
  selection.end(1)
  expect(selection.rect).toEqual(top)

  const free = new CaptureSelection({ width: 800, height: 600 })
  free.begin(2, { x: 120, y: 120 }, undefined, top)
  free.update(2, { x: 250, y: 220 })
  free.end(2)
  expect(free.rect).toEqual({ x: 120, y: 120, width: 130, height: 100 })

  const wayland = new CaptureSelection({ width: 800, height: 600 })
  wayland.begin(3, { x: 120, y: 120 })
  wayland.end(3)
  expect(wayland.rect).toBeNull()
})

clientTemplate(ScreenCaptureToolbar, 'src/views/screen-capture/ScreenCaptureToolbar.vue')
it.each([null, 'select', 'brush'] as const)('shows the approved toolbar and always enables confirmation (tool=%s)', activeTool => {
  const confirm = vi.fn()
  const view = renderView(ScreenCaptureToolbar, { activeTool, color: '#ef4444', strokeWidth: 4, canUndo: false, canRedo: false, busy: false, onAction: confirm })
  try {
    const buttons = nodes(view.root).filter(node => node.tag === 'button')
    expect(buttons.filter(node => node.props['data-action']).map(node => node.props['data-action'])).toEqual(['save', 'cancel', 'confirm'])
    expect(buttons.filter(node => node.props['data-tool']).map(node => node.props['data-tool'])).toEqual(['select', 'rect', 'ellipse', 'arrow', 'brush', 'text', 'mosaic'])
    const mosaic = nodes(buttons.find(node => node.props['data-tool'] === 'mosaic')!)
    const pixels = mosaic.filter(node => node.tag === 'rect' && node.props['fill-opacity'] !== undefined)
    expect(pixels).toHaveLength(16)
    expect(new Set(pixels.map(node => node.props['fill-opacity'])).size).toBeGreaterThan(4)
    expect(mosaic.some(node => node.tag === 'rect' && Number(node.props.rx) === 3)).toBe(true)
    expect(buttons.filter(node => node.props['data-color'])).toHaveLength(activeTool === 'brush' ? 5 : 0)
    expect(buttons.filter(node => node.props['data-stroke-width'])).toHaveLength(activeTool === 'brush' ? 3 : 0)
    const check = buttons.find(node => node.props['data-action'] === 'confirm')!
    expect(check.props.disabled).toBe(false)
    check.props.onClick()
    expect(confirm).toHaveBeenCalledWith('confirm')
  } finally { view.unmount() }
})

it('confirms globally through the existing clipboard route and falls back after losing a chat target', async () => {
  const png = new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' })
  const payload = { png, selection: { x: 0, y: 0, width: 2, height: 2 } }
  for (const chatTarget of [false, true]) {
    let mounted: CaptureOverlayMountOptions | undefined
    const invoke = vi.fn(async (command: string) => {
      if (command === 'screen_capture_submit_result') return {
        sessionId: 'test', resultId: 'result', width: 2, height: 2,
        filename: 'capture.png', mimeType: 'image/png', byteLen: 8,
      }
    })
    const session = createCaptureOverlaySession({ overlayGeneration: 1, invoke, mount: (_image, options) => {
      mounted = options
      return { awaitPaint: vi.fn(async () => {}), setCanConfirm: vi.fn(), dispose: vi.fn() }
    } })
    const frame = { sessionId: 'test', overlayGeneration: 1, canConfirm: chatTarget, descriptor: { sessionId: 'test', windows: [top] } } as CaptureFrameAvailable
    await session.present({} as ImageData, frame)
    expect(mounted?.windows).toEqual([top])
    if (chatTarget) session.targetUnavailable({ sessionId: 'test', overlayGeneration: 1 })
    await mounted!.onExport('confirm', payload)
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['screen_capture_submit_result', 'screen_capture_copy_result'])
    session.dispose()
  }
})

it('does not acknowledge overlay presentation before its paint completes', async () => {
  let painted!: () => void
  const wait = new Promise<void>(resolve => { painted = resolve })
  const session = createCaptureOverlaySession({
    overlayGeneration: 1, invoke: vi.fn(),
    mount: () => ({ awaitPaint: () => wait, setCanConfirm: vi.fn(), dispose: vi.fn() }),
  })
  const frame = { sessionId: 'test', overlayGeneration: 1, canConfirm: false, descriptor: { sessionId: 'test' } } as CaptureFrameAvailable
  const onPresented = vi.fn()
  const presenting = session.present({} as ImageData, frame).then(onPresented)
  await Promise.resolve()
  expect(onPresented).not.toHaveBeenCalled()
  painted()
  await presenting
  expect(onPresented).toHaveBeenCalledOnce()
  session.dispose()
})
