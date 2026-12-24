import MarkdownContent from '@/components/MarkdownContent.vue'
import { expect, it, vi } from 'vitest'
import { DataType } from '@/lib/data'
import type { ILightBox } from '@/stores/temp'
import MarkdownPreviewView from '@/views/markdown-preview/MarkdownPreviewView.vue'
import { clientTemplate, fire, nodes, renderView } from '../helpers/vue-node-renderer'

const store = vi.hoisted(() => ({ lightbox: { visible: false } as ILightBox }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => store }))
vi.mock('@/hooks/lightbox-route', () => ({ useLightboxSources: vi.fn() }))

it('opens Markdown images with the shared read-only media viewer and preserves links', () => {
  clientTemplate(MarkdownContent, 'src/components/MarkdownContent.vue')
  const page = clientTemplate(MarkdownPreviewView, 'src/views/markdown-preview/MarkdownPreviewView.vue')
  const view = renderView(page, {}, { Lightbox: () => null })
  try {
    const body = nodes(view.root).find(node => node.props.class === 'md-container')!
    const target = { tagName: 'IMG', dataset: {}, getAttribute: () => target.src, src: 'https://example.org/media?id=123', alt: 'Photo', closest: () => null }
    for (const ignored of [{ ...target, closest: (selector: string) => selector === 'a[href]' }, { ...target, src: '' }, { ...target, tagName: 'VIDEO' }]) {
      fire(body, 'onClick', { target: ignored })
      expect(store.lightbox.visible).toBe(false)
    }
    fire(body, 'onClick', { target })
    expect(store.lightbox.visible).toBe(true)
    expect(store.lightbox.readOnly).toBe(true)
    expect(store.lightbox.sources[store.lightbox.index]).toMatchObject({
      imageOrigin: 'web', src: target.src, name: target.alt, type: DataType.IMAGE, viewOriginImage: true,
    })
    fire(body, 'onClick', { target: { ...target, dataset: { attachment: '' } } })
    expect(store.lightbox.sources[0]).toMatchObject({ imageOrigin: 'attachment', path: '' })
  } finally {
    view.unmount()
  }
})
