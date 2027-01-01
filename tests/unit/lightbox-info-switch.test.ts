import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref, type FunctionalComponent } from 'vue'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import Lightbox from '@/components/lightbox/lightbox.vue'
import type { ISource } from '@/components/lightbox/types'
import { useOpenMedia } from '@/hooks/open-media'
import { DataType } from '@/lib/data'
import { gqlFetch } from '@/lib/api/gql-client'
import { click, clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/lib/device/client-id', () => ({ getDesktopClientId: () => 'fixture' }))
vi.hoisted(() => { vi.stubGlobal('__IS_TAURI__', false); vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); vi.stubGlobal('window', { AudioContext: class {}, addEventListener() {}, removeEventListener() {}, getSelection: () => null, location: { protocol: 'http:' } }) })
const fixture = vi.hoisted(() => ({ store: undefined as any, main: undefined as any }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => fixture.store }))
vi.mock('@/stores/main', async (original) => ({ ...await original<object>(), useMainStore: () => fixture.main }))
vi.mock('@/lib/api/file', async (original) => ({ ...await original<object>(), resolveFileUrlByPath: async (_o: unknown, _k: unknown, path: string) => '/fixture' + path }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@/lib/api/gql-client', async (original) => ({ ...await original<object>(), gqlFetch: vi.fn() }))
vi.mock('@/lib/api/query', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api/query')>()
  return { ...actual, fileInfoGQL: 'fileInfo', tagRelationsGQL: 'tagRelations', tagsGQL: 'tags', mediaBucketsGQL: 'mediaBuckets', imagesGQL: 'images' }
})
vi.mock('@/hooks/native-resource-url', () => ({ createNativeResourceOwner: () => ({ dispose: vi.fn() }), isNativeResourceUrl: () => false }))
vi.mock('@/lib/api/tauri-window', () => ({ openMediaInWindow: vi.fn(), openImageEditor: vi.fn() }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn(), promptModal: vi.fn() }))
vi.mock('vue-i18n', async (original) => ({ ...await original<object>(), useI18n: () => ({ t: (key: string) => key }) }))

clientTemplate(Lightbox, 'src/components/lightbox/lightbox.vue')

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type Detail = { path?: string; fileInfo: any; itemTags?: unknown }

function mountLightbox() {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('Image', class { removeAttribute() {} })
  setActivePinia(createPinia())
  fixture.store = defineStore('test-temp', { state: () => ({
    lightbox: { visible: false, sources: [] as ISource[], index: -1, readOnly: false },
    counter: {}, app: { appDir: '/fixture' },
    urlTokenKey: null,
  }) })()
  fixture.main = defineStore('test-main', { state: () => ({ lightboxInfoVisible: true, imageViewQuality: 'fast' }) })()
  vi.stubGlobal('window', { getSelection: () => null, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), getElementById: vi.fn(), querySelector: vi.fn() })
  const renders: Detail[] = []
  const instances: unknown[] = []
  const Info = defineComponent({
    name: 'LightboxInfoStub',
    props: { current: { type: Object, default: undefined }, fileInfo: { type: Object, default: null }, itemTags: { type: Array, default: () => [] } },
    setup(props) {
      instances.push({})
      return () => {
        renders.push({ path: (props.current as ISource | undefined)?.path, fileInfo: props.fileInfo, itemTags: props.itemTags })
        return h('section', { class: 'info-stub' })
      }
    },
  })
  const Empty = { render: () => null }
  const Shell = defineComponent({
    setup() {
      provide('compactLayout', ref(false))
      provide('isPhone', false)
      provide('isTablet', false)
      return () => h(Lightbox)
    },
  })
  const view = renderView(Shell, {}, {
    LightboxInfo: Info, LightboxThumbnails: Empty, LightboxHeader: Empty, DownloadButton: Empty, VIconButton: Empty, LightboxFileDetails: Empty,
    LightboxFileTags: Empty, ItemTags: Empty, BulkTagDropdown: Empty, BottomSheet: Empty, VCircularProgress: Empty,
    LightboxQualityDropdown: Empty, LightboxFileActionButtons: Empty, LightboxMoveToFolders: Empty,
  })
  return { ...view, renders, instances, info: () => nodes(view.portal).find(node => node.props.class === 'info-stub') }
}

const sources = ['a', 'b', 'c'].map((id): ISource => {
  const name = `${id}.png`
  const path = `/fixture/${name}`
  return { name, path, src: path, size: 1, durationMs: 0, type: DataType.IMAGE, data: { id, name, path } }
})
const infoOf = (path: string) => ({ path, updatedAt: '2026-12-19T00:00:00Z', data: { width: 100, height: 50 } })
const tagsOf = (id: string) => [{ tagId: 'tag-' + id, key: id }]

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function settle() {
  await flush()
  await vi.advanceTimersByTimeAsync(0)
  await flush()
}

const next = (view: ReturnType<typeof mountLightbox>) => click(nodes(view.portal).find(node => node.props.class === 'btn-next')!)

function respondPerImage(pending: Record<string, Promise<any>> = {}) {
  vi.mocked(gqlFetch).mockImplementation(async (document: any, variables: any) => {
    const path: string = document === 'fileInfo' ? variables.path : ''
    const key: string = document === 'tagRelations' ? variables.keys?.[0] : ''
    const id = (path || key).replace(/^.*\/|\.png$/g, '')
    if (pending[document + ':' + id]) return pending[document + ':' + id]
    if (document === 'fileInfo') return { data: { fileInfo: infoOf(path) } }
    if (document === 'tagRelations') return { data: { tagRelations: tagsOf(key) } }
    if (document === 'tags') return { data: { tags: [] } }
    return { data: {} }
  })
}

it('waits for the newest decoded image and keeps both frames during each fade', async () => {
  vi.useFakeTimers()
  const view = mountLightbox()
  respondPerImage()
  const image = (name: string) => nodes(view.portal).find(node => node.tag === 'img' && node.props.alt === name)!
  const layer = (name: string) => image(name).parent!.parent!
  const loading = () => nodes(view.portal).some(node => node.props.class === 'loading')
  const loaded = (name: string, decode?: () => Promise<void>) =>
    fire(image(name), 'onLoad', { currentTarget: { decode, width: 50, naturalWidth: 100 } })
  const finishFade = (name: string) => {
    const frame = layer(name)
    fire(frame, 'onAnimationend', { target: frame, currentTarget: frame })
  }

  try {
    useOpenMedia().open(0, sources)
    await settle()
    loaded('a.png')
    await settle()
    expect(layer('a.png').style.display).toBe('')
    expect(loading()).toBe(false)

    next(view)
    await settle()
    const second = deferred<void>()
    loaded('b.png', () => second.promise)
    await settle()
    expect(layer('a.png').style.display).toBe('')
    expect(layer('b.png').style.display).toBe('none')
    expect(loading()).toBe(true)

    next(view)
    await settle()
    second.resolve()
    await settle()
    expect(image('b.png')).toBeUndefined()
    expect(layer('a.png').style.display).toBe('')
    expect(loading()).toBe(true)

    const third = image('c.png')
    loaded('c.png')
    await settle()
    expect(layer('a.png').style.display).toBe('')
    expect(layer('a.png').props['aria-hidden']).toBe(true)
    expect(image('c.png')).toBe(third)
    expect(layer('c.png').props.class).toContain('is-entering')
    expect(layer('c.png').style.display).toBe('')
    expect(loading()).toBe(false)

    click(nodes(view.portal).find(node => node.props.class === 'btn-prev')!)
    await settle()
    loaded('b.png')
    await settle()
    expect(layer('b.png').style.display).toBe('none')
    expect(layer('a.png').style.display).toBe('')
    finishFade('c.png')
    await settle()
    expect(image('a.png')).toBeUndefined()
    expect(layer('c.png').style.display).toBe('')
    expect(layer('b.png').props.class).toContain('is-entering')
    finishFade('b.png')
    await settle()
    expect(image('c.png')).toBeUndefined()
    expect(layer('b.png').props.class).not.toContain('is-entering')
  } finally {
    view.unmount()
  }
})

it('keeps the previous image details and tags while the next image details load, then swaps them in', async () => {
  vi.useFakeTimers()
  const view = mountLightbox()
  const infoB = deferred<any>()
  const tagsB = deferred<any>()
  respondPerImage({ 'fileInfo:b': infoB.promise, 'tagRelations:b': tagsB.promise })
  try {
    useOpenMedia().open(0, sources)
    await settle()
    expect(view.info()).toBeDefined()
    expect(view.renders.at(-1)).toMatchObject({ path: '/fixture/a.png', fileInfo: infoOf('/fixture/a.png'), itemTags: tagsOf('a') })
    const mounted = view.info()
    const from = view.renders.length

    next(view)
    await settle()
    expect(view.renders.at(-1)?.path).toBe('/fixture/b.png')
    // While b's queries are in flight the panel keeps showing a's details instead of blanking.
    const during = view.renders.slice(from)
    expect(during.length).toBeGreaterThan(0)
    for (const render of during) {
      expect(render.fileInfo).toEqual(infoOf('/fixture/a.png'))
      expect(render.itemTags).toEqual(tagsOf('a'))
    }
    // The info panel itself is not unmounted and remounted on navigation.
    expect(view.info()).toBe(mounted)

    infoB.resolve({ data: { fileInfo: infoOf('/fixture/b.png') } })
    await settle()
    expect(view.renders.at(-1)).toMatchObject({ path: '/fixture/b.png', fileInfo: infoOf('/fixture/b.png') })
    tagsB.resolve({ data: { tagRelations: tagsOf('b') } })
    await settle()
    expect(view.renders.at(-1)).toMatchObject({ path: '/fixture/b.png', fileInfo: infoOf('/fixture/b.png'), itemTags: tagsOf('b') })
    expect(view.info()).toBe(mounted)
    expect(view.renders.slice(from).some(render => render.fileInfo == null)).toBe(false)
  } finally {
    view.unmount()
  }
})

it('ignores out-of-order responses: a slow previous image never overwrites the current one', async () => {
  vi.useFakeTimers()
  const view = mountLightbox()
  const infoB = deferred<any>()
  const tagsB = deferred<any>()
  respondPerImage({ 'fileInfo:b': infoB.promise, 'tagRelations:b': tagsB.promise })
  try {
    useOpenMedia().open(0, sources)
    await settle()
    expect(view.renders.at(-1)?.fileInfo).toEqual(infoOf('/fixture/a.png'))
    const from = view.renders.length
    next(view)
    await settle()
    next(view)
    await settle()
    expect(view.renders.at(-1)).toMatchObject({ path: '/fixture/c.png', fileInfo: infoOf('/fixture/c.png'), itemTags: tagsOf('c') })
    infoB.resolve({ data: { fileInfo: infoOf('/fixture/b.png') } })
    tagsB.resolve({ data: { tagRelations: tagsOf('b') } })
    await settle()
    expect(view.renders.at(-1)).toMatchObject({ path: '/fixture/c.png', fileInfo: infoOf('/fixture/c.png'), itemTags: tagsOf('c') })
    expect(view.renders.slice(from).some(render => render.fileInfo == null)).toBe(false)
  } finally {
    view.unmount()
  }
})

it('drops the previous image details when the next image details fail to load', async () => {
  vi.useFakeTimers()
  const view = mountLightbox()
  respondPerImage()
  try {
    useOpenMedia().open(0, sources)
    await settle()
    expect(view.renders.at(-1)?.fileInfo).toEqual(infoOf('/fixture/a.png'))
    vi.mocked(gqlFetch).mockImplementation(async (document: any) => {
      if (document === 'fileInfo' || document === 'tagRelations') return { data: null, errors: [{ message: 'boom' }] }
      return { data: { tags: [] } }
    })
    next(view)
    await settle()
    expect(view.renders.at(-1)).toMatchObject({ path: '/fixture/b.png', fileInfo: null, itemTags: [] })
  } finally {
    view.unmount()
  }
})

it('clears the details when the lightbox closes', async () => {
  vi.useFakeTimers()
  const view = mountLightbox()
  respondPerImage()
  try {
    useOpenMedia().open(0, sources)
    await settle()
    expect(view.renders.at(-1)?.fileInfo).toEqual(infoOf('/fixture/a.png'))
    fixture.store.lightbox.visible = false
    await settle()
    useOpenMedia().open(1, sources)
    const infoB = deferred<any>()
    respondPerImage({ 'fileInfo:b': infoB.promise })
    await settle()
    // Reopening starts blank rather than showing the previously closed image's details.
    expect(view.renders.at(-1)).toMatchObject({ path: '/fixture/b.png', fileInfo: null })
    infoB.resolve({ data: { fileInfo: infoOf('/fixture/b.png') } })
    await settle()
    expect(view.renders.at(-1)?.fileInfo).toEqual(infoOf('/fixture/b.png'))
  } finally {
    view.unmount()
  }
})
