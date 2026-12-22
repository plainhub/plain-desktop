import { expect, it, vi } from 'vitest'
import { markRaw } from 'vue'
import LightboxThumbnails from '@/components/lightbox/LightboxThumbnails.vue'
import { clientTemplate, flush, fire, nodes, renderView, click } from '../helpers/vue-node-renderer'

vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: null }) }))
vi.mock('@/components/lightbox/utils/thumbnail', () => ({ previewThumbnail: () => '' }))

it('renders the visible fixed-size thumbnails after scrolling and resizing', async () => {
  const sources = Array.from({ length: 40 }, (_, index) => ({ name: `Image ${index}`, src: '', path: '', size: 0, durationMs: 0 }))
  let resize!: () => void
  let strip!: { clientWidth: number; scrollLeft: number }
  const disconnect = vi.fn()
  const select = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe(element: typeof strip) { strip = element }
    disconnect = disconnect
  })
  const view = renderView(clientTemplate(LightboxThumbnails, 'src/components/lightbox/LightboxThumbnails.vue'),
    { sources, index: 0, ready: true, onSelect: select }, { MediaThumbnail: () => null }, node => {
      if (node.tag === 'div') Object.assign(markRaw(node), { clientWidth: 480, scrollLeft: 0 })
    })
  const buttons = () => nodes(view.root).filter(node => node.tag === 'button')
  try {
    await flush()
    expect(buttons()).toHaveLength(11)
    const scrollElement = nodes(view.root).find(node => node.props.class === 'thumbnails')!
    strip.scrollLeft = 48 * 12
    fire(scrollElement, 'onScroll', {})
    await flush()
    expect(buttons()[0]?.props['aria-label']).toBe('Image 12')
    click(buttons()[0]!)
    expect(select).toHaveBeenCalledWith(12)
    strip.clientWidth = 240
    resize()
    await flush()
    expect(buttons()).toHaveLength(6)
    expect(buttons()[0]?.props['aria-current']).toBe(true)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
  expect(disconnect).toHaveBeenCalledOnce()
})
