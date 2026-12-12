import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, reactive, ref } from 'vue'
import { thumbHashPreview } from '@/lib/media/thumb-hash'
import BucketThumb from '@/components/BucketThumb.vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import { clientTemplate, fire, flush, nodes, renderView, type Node } from '../helpers/vue-node-renderer'

vi.mock('pinia', () => ({ storeToRefs: (store: object) => store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null) }) }))
vi.mock('@/lib/api/file', () => ({
  getFileId: (_key: unknown, path: string) => path,
  getFileUrl: (id: string, query: string) => `/fs?id=${id}${query}`,
}))

vi.mock('@/lib/media/thumb-hash', () => ({
  thumbHashPreview: vi.fn(() => ({ width: 8, height: 8 })),
}))

const scroller = { clientHeight: 640 } as Element
let bounds: IntersectionObserverInit | undefined
const observed = new Set<Node>()
let notify!: (entries: { target: Node; isIntersecting: boolean }[]) => void

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: Parameters<typeof notify>[0], observer: { unobserve(node: Node): void }) => void, options: IntersectionObserverInit) {
      bounds = options
      notify = entries => callback(entries, this)
    }
    observe(node: Node) { observed.add(node) }
    unobserve(node: Node) { observed.delete(node) }
  })
})

function mountThumbnail(props: { src: string; thumbHash?: string; priority?: 'high' | 'low' }) {
  const component = clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  const options = reactive(props)
  const draw = vi.fn()
  const requests: string[] = []
  const view = renderView({ setup: () => () => h(component, options) }, {}, {}, element => {
    Object.assign(element, { closest: (selector: string) => selector === '.scroll-content' ? scroller : null })
    Object.defineProperty(element, 'dataset', { get: () => ({ src: element.props['data-src'], thumbHash: element.props['data-thumb-hash'] }) })
    if (element.tag === 'img') {
      Object.assign(element, { hasAttribute: (name: string) => Object.hasOwn(element.props, name) })
      Object.defineProperty(element, 'src', { set: (value: string) => {
        element.props.src = value
        requests.push(value)
      } })
    }
    if (element.tag === 'canvas') Object.assign(element, { getContext: () => ({ putImageData: draw }) })
  })
  return { view, options, get image() { return nodes(view.root).find(node => node.tag === 'img')! }, draw, requests }
}

function intersect(view: ReturnType<typeof renderView>, isIntersecting: boolean) {
  notify(nodes(view.root).filter(node => observed.has(node)).map(target => ({ target, isIntersecting })))
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('loads a row one screen ahead inside the media scroller and defers distant rows', () => {
  const near = mountThumbnail({ src: '/next.png' })
  const far = mountThumbnail({ src: '/later.png' })
  try {
    const margin = bounds?.root === scroller ? parseInt(bounds.rootMargin ?? '0') : 0
    intersect(near.view, margin >= 600)
    intersect(far.view, margin >= 1200)
    expect(near.requests).toEqual(['/next.png'])
    expect(far.requests).toEqual([])
  } finally {
    near.view.unmount()
    far.view.unmount()
  }
})

it('requests a thumbnail once it enters view and releases unmounted thumbnails', () => {
  const first = mountThumbnail({ src: '/visible.png' })
  const second = mountThumbnail({ src: '/below-fold.png' })
  expect([first.image.props.src, second.image.props.src]).toEqual([undefined, undefined])
  expect(observed.size).toBe(2)
  notify([{ target: first.image, isIntersecting: true }, { target: second.image, isIntersecting: false }])
  expect(first.image.props.src).toBe('/visible.png')
  expect(second.image.props.src).toBeUndefined()
  expect(observed.has(first.image)).toBe(false)
  notify([{ target: second.image, isIntersecting: true }])
  expect(second.image.props.src).toBe('/below-fold.png')
  const hidden = mountThumbnail({ src: '/removed.png' })
  const removedImage = hidden.image
  hidden.view.unmount()
  expect(removedImage.props.src).toBeUndefined()
  expect(observed.size).toBe(0)
  second.view.unmount()
  first.view.unmount()
})

it('requests the eager image with high priority on mount before an intersection', () => {
  const first = mountThumbnail({ src: '/first.png', priority: 'high' })
  try {
    expect(first.image.props.fetchpriority).toBe('high')
    expect(first.image.props.src).toBe('/first.png')
  } finally { first.view.unmount() }
})

it('promotes an existing image once and waits for visibility again when its URL changes', async () => {
  const thumbnail = mountThumbnail({ src: '/old.png' })
  try {
    thumbnail.options.priority = 'high'
    await flush()
    expect(thumbnail.requests).toEqual(['/old.png'])
    expect(thumbnail.image.props.fetchpriority).toBe('high')
    thumbnail.options.priority = undefined
    await flush()
    thumbnail.options.priority = 'high'
    await flush()
    expect(thumbnail.requests).toEqual(['/old.png'])
    thumbnail.options.priority = undefined
    thumbnail.options.src = '/replacement.png'
    await flush()
    expect(thumbnail.image.props.src).toBeUndefined()
    intersect(thumbnail.view, true)
    expect(thumbnail.requests).toEqual(['/old.png', '/replacement.png'])
  } finally { thumbnail.view.unmount() }
})

it('decodes and draws each placeholder only when its thumbnail is visible', async () => {
  const visible = mountThumbnail({ src: '/grid.png', thumbHash: 'grid-hash', priority: 'high' })
  const hidden = mountThumbnail({ src: '/cover.png', thumbHash: 'cover-hash' })
  try {
    intersect(hidden.view, false)
    await flush()
    expect(thumbHashPreview).not.toHaveBeenCalled()
    expect(hidden.draw).not.toHaveBeenCalled()
    intersect(visible.view, true)
    await flush()
    expect(thumbHashPreview).toHaveBeenCalledExactlyOnceWith('grid-hash')
    expect(visible.draw).toHaveBeenCalledTimes(1)
    expect(hidden.draw).not.toHaveBeenCalled()
    fire(visible.image, 'onLoad', undefined)
    await flush()
    expect(nodes(visible.view.root).some(node => node.tag === 'canvas')).toBe(false)
    hidden.options.thumbHash = 'updated-cover-hash'
    await flush()
    expect(thumbHashPreview).toHaveBeenCalledTimes(1)
    intersect(hidden.view, true)
    await flush()
    expect(thumbHashPreview).toHaveBeenCalledTimes(2)
    expect(thumbHashPreview).toHaveBeenLastCalledWith('updated-cover-hash')
    expect(hidden.draw).toHaveBeenCalledTimes(1)
  } finally {
    visible.view.unmount()
    hidden.view.unmount()
  }
})

it.each([false, true])('keeps and retries folder covers before showing the fallback (custom: %s)', async custom => {
  clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  clientTemplate(BucketThumb, 'src/components/BucketThumb.vue')
  const items = ref(['photo.jpg', 'clip.mp4', 'track.mp3', 'second.jpg', 'unused.jpg'].map(path => ({ path, updatedAt: '1', thumbHash: null })))
  const size = ref<'XS' | 'SM'>('XS')
  const view = renderView({ setup: () => () => h(BucketThumb, { items: items.value, size: size.value }, custom ? { fallback: () => h('i-material-symbols:folder-outline-rounded') } : undefined) },
    {}, {}, element => Object.assign(element, { closest: () => null, ownerDocument: {} }))
  const images = () => nodes(view.root).filter(node => node.tag === 'img')
  const folder = () => nodes(view.root).find(node => node.tag.startsWith('i-material-symbols:folder'))?.tag
  const grid = () => view.root.children[0]!.props.class
  try {
    expect(images().map(img => img.props.fetchpriority)).toEqual(Array(4).fill('low'))
    expect(images().every(img => !img.props.src)).toBe(true)
    size.value = 'SM'
    await flush()
    expect(images().every(img => img.props.fetchpriority === undefined)).toBe(true)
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
