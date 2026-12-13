import { afterEach, expect, it, vi } from 'vitest'
import { h, reactive, ref } from 'vue'
import { thumbHashPreview } from '@/lib/media/thumb-hash'
import BucketThumb from '@/components/BucketThumb.vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import { clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('pinia', () => ({ storeToRefs: (store: object) => store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null) }) }))
vi.mock('@/lib/api/file', () => ({
  getFileId: (_key: unknown, path: string) => path,
  getFileUrl: (id: string, query: string) => `/fs?id=${id}${query}`,
}))

vi.mock('@/lib/media/thumb-hash', () => ({
  thumbHashPreview: vi.fn(() => ({ width: 8, height: 8 })),
}))

afterEach(() => vi.clearAllMocks())

it('sets every thumbnail source on mount without a visibility callback', () => {
  const sources = Array.from({ length: 48 }, (_, index) => '/tile-' + index + '.png')
  const component = clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  const view = renderView({ setup: () => () => h('section', sources.map(src => h(component, { src }))) })
  try {
    expect(nodes(view.root).filter(node => node.tag === 'img').map(image => image.props.src)).toEqual(sources)
  } finally { view.unmount() }
})

it('draws the placeholder immediately and replaces it when the source changes', async () => {
  const component = clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  const options = reactive({ src: '/first.png', thumbHash: 'first' })
  const draw = vi.fn()
  const view = renderView({ setup: () => () => h(component, options) }, {}, {}, element => {
    if (element.tag === 'canvas') Object.assign(element, { getContext: () => ({ putImageData: draw }) })
  })
  const image = () => nodes(view.root).find(node => node.tag === 'img')!
  try {
    expect(thumbHashPreview).toHaveBeenCalledExactlyOnceWith('first')
    expect(draw).toHaveBeenCalledTimes(1)
    fire(image(), 'onLoad', undefined)
    await flush()
    expect(nodes(view.root).some(node => node.tag === 'canvas')).toBe(false)
    options.src = '/next.png'
    options.thumbHash = 'next'
    await flush()
    expect(image().props.src).toBe('/next.png')
    expect(thumbHashPreview).toHaveBeenLastCalledWith('next')
    expect(draw).toHaveBeenCalledTimes(2)
  } finally { view.unmount() }
})

it.each([false, true])('keeps and retries folder covers before showing the fallback (custom: %s)', async custom => {
  clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  clientTemplate(BucketThumb, 'src/components/BucketThumb.vue')
  const items = ref(['photo.jpg', 'clip.mp4', 'track.mp3', 'second.jpg', 'unused.jpg'].map(path => ({ path, updatedAt: '1', thumbHash: null })))
  const size = ref<'XS' | 'SM'>('XS')
  const view = renderView({ setup: () => () => h(BucketThumb, { items: items.value, size: size.value }, custom ? { fallback: () => h('i-material-symbols:folder-outline-rounded') } : undefined) })
  const images = () => nodes(view.root).filter(node => node.tag === 'img')
  const folder = () => nodes(view.root).find(node => node.tag.startsWith('i-material-symbols:folder'))?.tag
  const grid = () => view.root.children[0]!.props.class
  try {
    expect(images().map(img => img.props.src)).toEqual(items.value.slice(0, 4).map(item => '/fs?id=' + item.path + '&size=XS&v=1'))
    size.value = 'SM'
    await flush()
    expect(images().every(img => img.props.src.includes('size=SM'))).toBe(true)
    size.value = 'XS'
    await flush()
    expect(images()).toHaveLength(4)
    expect(folder()).toBeUndefined()
    expect(grid()).toContain('count-4')

    fire(images()[0]!, 'onError', undefined)
    await flush()
    expect(images()).toHaveLength(3)
    expect(grid()).toContain('count-3')
    expect(images()[0]!.parent!.props.class).toContain('wide')
    fire(images()[1]!, 'onLoad', undefined)
    await flush()
    expect(folder()).toBeUndefined()
    expect(images()).toHaveLength(3)

    items.value = items.value.map(item => ({ ...item, updatedAt: '2' }))
    await flush()
    expect(images()).toHaveLength(4)
    expect(images()[0]!.props.src).toContain('size=XS&v=2')

    for (const image of images()) fire(image, 'onError', undefined)
    await flush()
    expect(images()).toHaveLength(0)
    expect(folder()).toBe(custom ? 'i-material-symbols:folder-outline-rounded' : 'i-material-symbols:folder-rounded')
    expect(grid()).toContain('count-0')
  } finally {
    view.unmount()
  }
})
