import ImageLightbox from '@/components/ImageLightbox.vue'
import MarkdownContent from '@/components/MarkdownContent.vue'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import MarkdownPreviewView from '@/views/markdown-preview/MarkdownPreviewView.vue'
import { clientTemplate, fire, nodes, renderView } from '../helpers/vue-node-renderer'

it('opens the clicked Markdown image at its rendered URL and closes it with Escape', async () => {
  clientTemplate(MarkdownContent, 'src/components/MarkdownContent.vue')
  clientTemplate(ImageLightbox, 'src/components/ImageLightbox.vue')
  const page = clientTemplate(MarkdownPreviewView, 'src/views/markdown-preview/MarkdownPreviewView.vue')
  vi.stubGlobal('window', new EventTarget())
  const view = renderView(page, {}, { 'i-lucide-x': () => null })
  try {
    const body = nodes(view.root).find(node => node.props.class === 'md-container')!
    const image = () => nodes(view.portal).find(node => node.tag === 'img')
    const target = { tagName: 'IMG', src: 'https://example.org/photo.png', alt: 'Photo', closest: () => null }
    for (const ignored of [{ ...target, closest: (selector: string) => selector === 'a[href]' }, { ...target, src: '' }, { ...target, tagName: 'VIDEO' }]) {
      fire(body, 'onClick', { target: ignored })
      await nextTick()
      expect(image()).toBeUndefined()
    }
    fire(body, 'onClick', { target })
    await nextTick()
    expect(image()?.props.src).toBe(target.src)
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    await nextTick()
    expect(image()).toBeUndefined()
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
