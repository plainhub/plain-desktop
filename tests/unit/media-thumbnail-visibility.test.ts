import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import BucketThumb from '@/components/BucketThumb.vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import { clientTemplate, fire, flush, nodes, renderView, type Node } from '../helpers/vue-node-renderer'

vi.mock('pinia', () => ({ storeToRefs: (store: object) => store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null) }) }))
vi.mock('@/lib/api/file', () => ({
  getFileId: (_key: unknown, path: string) => path,
  getFileUrl: (id: string, query: string) => `/fs?id=${id}${query}`,
}))

afterEach(() => vi.unstubAllGlobals())

it('requests a thumbnail once it enters view and releases unmounted thumbnails', () => {
  const observed = new Set<Node>()
  let notify!: (entries: { target: Node; isIntersecting: boolean }[]) => void
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: Parameters<typeof notify>[0], observer: { unobserve(image: Node): void }) => void) {
      notify = entries => callback(entries, this)
    }
    observe(image: Node) { observed.add(image) }
    unobserve(image: Node) { observed.delete(image) }
  })
  const component = clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  function mount(src: string) {
    const view = renderView(component, { src }, {}, element => {
      Object.defineProperties(element, {
        dataset: { get: () => ({ src: element.props['data-src'] }) },
        src: { set: (value: string) => { element.props.src = value } },
      })
    })
    return { view, image: nodes(view.root).find(node => node.tag === 'img')! }
  }
  const first = mount('/visible.png')
  const second = mount('/below-fold.png')
  expect([first.image.props.src, second.image.props.src]).toEqual([undefined, undefined])
  expect(observed.size).toBe(2)
  notify([{ target: first.image, isIntersecting: true }, { target: second.image, isIntersecting: false }])
  expect(first.image.props.src).toBe('/visible.png')
  expect(second.image.props.src).toBeUndefined()
  expect(observed.has(first.image)).toBe(false)
  notify([{ target: second.image, isIntersecting: true }])
  expect(second.image.props.src).toBe('/below-fold.png')
  const hidden = mount('/removed.png')
  hidden.view.unmount()
  expect(hidden.image.props.src).toBeUndefined()
  expect(observed.size).toBe(0)
  second.view.unmount()
  first.view.unmount()
})

it.each([false, true])('keeps and retries folder covers before showing the fallback (custom: %s)', async custom => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} })
  clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  clientTemplate(BucketThumb, 'src/components/BucketThumb.vue')
  const items = ref(['photo.jpg', 'clip.mp4', 'track.mp3', 'second.jpg', 'unused.jpg'].map(path => ({ path, updatedAt: '1', thumbHash: null })))
  const view = renderView({ setup: () => () => h(BucketThumb, { items: items.value, size: 'XS' }, custom ? { fallback: () => h('i-material-symbols:folder-outline-rounded') } : undefined) })
  const images = () => nodes(view.root).filter(node => node.tag === 'img')
  const folder = () => nodes(view.root).find(node => node.tag.startsWith('i-material-symbols:folder'))?.tag
  const grid = () => view.root.children[0]!.props.class
  try {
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
    expect(images()[0]!.props['data-src']).toContain('size=XS&v=2')

    for (const image of images()) fire(image, 'onError', undefined)
    await flush()
    expect(images()).toHaveLength(0)
    expect(folder()).toBe(custom ? 'i-material-symbols:folder-outline-rounded' : 'i-material-symbols:folder-rounded')
    expect(grid()).toContain('count-0')
  } finally {
    view.unmount()
  }
})
