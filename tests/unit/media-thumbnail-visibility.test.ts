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

it('composes only decoded folder covers and shows the folder icon until one is available', async () => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} })
  clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  clientTemplate(BucketThumb, 'src/components/BucketThumb.vue')
  const items = ref(Array.from({ length: 5 }, (_, index) => ({ path: `/track-${index}.mp3`, updatedAt: '1', thumbHash: null })))
  const view = renderView({ setup: () => () => h(BucketThumb, { items: items.value, size: 'XS', availableOnly: true }) })
  const images = () => nodes(view.root).filter(node => node.tag === 'img')
  const folder = () => nodes(view.root).some(node => node.tag === 'i-material-symbols:folder-rounded')
  try {
    expect(images()).toHaveLength(4)
    expect(folder()).toBe(true)
    fire(images()[0]!, 'onError', undefined)
    await flush()
    expect(folder()).toBe(true)

    fire(images()[2]!, 'onLoad', undefined)
    await flush()
    expect(folder()).toBe(false)
    expect(view.root.children[0]!.props.class).toContain('count-1')
    expect(images()[0]!.parent!.props.class).toContain('pending')
    expect(images()[2]!.parent!.props.class).not.toContain('pending')

    fire(images()[1]!, 'onLoad', undefined)
    fire(images()[3]!, 'onLoad', undefined)
    await flush()
    expect(view.root.children[0]!.props.class).toContain('count-3')
    expect(images()[1]!.parent!.props.class).toContain('wide')
    expect(images()[0]!.parent!.props.class).not.toContain('wide')

    items.value = items.value.map(item => ({ ...item, updatedAt: '2' }))
    await flush()
    expect(folder()).toBe(true)
    expect(images()[2]!.props['data-src']).toContain('size=XS&v=2')
  } finally {
    view.unmount()
  }
})
