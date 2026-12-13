import { h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import FileThumb from '@/components/files/FileThumb.vue'
import { clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')

it('loads each file thumbnail directly and keeps failures local to the source', async () => {
  const src = ref('/one.png')
  const view = renderView({
    setup: () => () => h('div', [src.value, '/two.png'].map(thumbUrl => h(FileThumb, { thumbUrl, extension: 'png', isDir: false }))),
  })
  const images = () => nodes(view.root).filter(node => node.tag === 'img')
  try {
    expect(images().map(img => img.props.src)).toEqual(['/one.png', '/two.png'])
    expect(images().some(img => img.props.loading === 'lazy')).toBe(false)
    fire(images()[0]!, 'onError', undefined)
    await flush()
    expect(images()[0]!.props.src).toBe('/ficons/png.svg')
    fire(images()[0]!, 'onError', undefined)
    await flush()
    expect(images().map(img => img.props.src)).toEqual(['/ficons/default.svg', '/two.png'])
    src.value = '/replacement.png'
    await flush()
    expect(images()[0]!.props.src).toBe('/replacement.png')
  } finally { view.unmount() }
})
