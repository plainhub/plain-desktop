
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref, type FunctionalComponent } from 'vue'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import Lightbox from '@/components/lightbox/lightbox.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import type { ISource } from '@/components/lightbox/types'
import { DataType } from '@/lib/data'
import { gqlFetch } from '@/lib/api/gql-client'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.hoisted(() => { vi.stubGlobal('__IS_TAURI__', false); vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); vi.stubGlobal('window', { AudioContext: class {}, addEventListener() {}, removeEventListener() {}, getSelection: () => null, location: { protocol: 'http:' } }) })
const fixture = vi.hoisted(() => ({ store: undefined as any, main: undefined as any }))
vi.mock('@/lib/device/client-id', () => ({ getDesktopClientId: () => 'fixture' }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => fixture.store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => fixture.main }))
vi.mock('@/plugins/router', () => ({ replacePath: vi.fn() }))
vi.mock('@/components/lightbox/LightboxMoveToFolders.vue', () => ({ default: moveStub('mobile-folders') }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn(), promptModal: vi.fn() }))
vi.mock('@/components/lightbox/OrganizeConfirmModal.vue', () => ({ default: {} }))
vi.mock('vue-i18n', async (original) => ({ ...await original<object>(), useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/api/gql-client', async (original) => ({ ...await original<object>(), gqlFetch: vi.fn() }))
vi.mock('@/hooks/native-resource-url', () => ({ createNativeResourceOwner: () => ({ dispose: vi.fn(), url: async () => undefined }), isNativeResourceUrl: () => false }))
vi.mock('@/lib/api/file', async (original) => ({ ...await original<object>(), resolveFileUrlByPath: async (_o: unknown, _k: unknown, path: string) => '/fixture' + path }))
vi.mock('@/lib/api/tauri-window', () => ({ openMediaInWindow: vi.fn(), openImageEditor: vi.fn() }))

clientTemplate(Lightbox, 'src/components/lightbox/lightbox.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(gqlFetch).mockReset()
  vi.mocked(gqlFetch).mockImplementation(async (_document: any, variables: any) => {
    const id = JSON.parse(String(variables.query).slice(4))
    const row = storedImages.get(id)
    return { data: { images: row ? [{ id, ...row }] : [] } } as any
  })
})

/** Where the backend stores each image, as lightbox.vue reads it back after a move or undo. */
const storedImages = new Map<string, { path: string; bucketId: string }>()

type Moved = Record<string, unknown>
const emitters: ((moved: Moved) => void)[] = []

/** Stands in for the folder grid and reports the path the info panel would display for the current image. */
function moveStub(name: string) {
  const Stub: FunctionalComponent<{ current?: ISource }> = (props, { emit }) => {
    emitters.push((moved) => emit('moved', moved))
    return h('div', { class: name }, [h('span', { class: name + '-path' }, props.current?.path ?? ''), h('span', { class: name + '-bucket' }, props.current?.data?.bucketId ?? '')])
  }
  Stub.props = ['current']
  Stub.emits = ['moved']
  return Stub
}

function open(index: number, sources: ISource[]) {
  fixture.store.lightbox.sources = sources
  fixture.store.lightbox.index = index
  fixture.store.lightbox.visible = true
}

function mountLightbox(phone: boolean) {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('Image', class { removeAttribute() {} })
  setActivePinia(createPinia())
  fixture.store = defineStore('test-temp', { state: () => ({
    lightbox: { visible: false, sources: [] as ISource[], index: -1, readOnly: false },
    counter: {}, app: { appDir: '/fixture' }, urlTokenKey: null,
  }) })()
  fixture.main = defineStore('test-main', { state: () => ({ lightboxInfoVisible: true, imageViewQuality: 'original', videoSortBy: 'NAME_ASC' }) })()
  vi.stubGlobal('window', { getSelection: () => null, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  const Empty = { render: () => null }
  const Sheet: FunctionalComponent = (_, { slots }) => h('div', [slots.default?.(), slots.footer?.()])
  const Shell = defineComponent({
    setup() {
      provide('compactLayout', ref(phone))
      provide('isPhone', phone)
      provide('isTablet', false)
      return () => h(Lightbox)
    },
  })
  emitters.length = 0
  storedImages.clear()
  return renderView(Shell, {}, {
    LightboxInfo: phone ? Empty : moveStub('desktop-info'),
    LightboxMoveToFolders: moveStub('mobile-folders'),
    LightboxFileDetails: moveStub('mobile-details'),
    LightboxHeader: Empty, VIconButton, LightboxFileTags: Empty, BottomSheet: Sheet, VCircularProgress: Empty, LightboxQualityDropdown: Empty, LightboxFileActionButtons: Empty,
  })
}

const source = (id: string, dir: string, bucketId: string): ISource => ({
  name: id + '.jpg', path: dir + '/' + id + '.jpg', src: '/fixture/' + id + '.jpg', size: 1, durationMs: 0,
  type: DataType.IMAGE, data: { id, path: dir + '/' + id + '.jpg', name: id + '.jpg', bucketId },
})

const text = (view: { portal: any; root: any }, cls: string) => {
  const node = [...nodes(view.portal), ...nodes(view.root)].find(n => n.props.class === cls)
  return node ? content(node) : undefined
}
const shownImage = (view: { portal: any }) => nodes(view.portal).find(node => node.tag === 'img')?.props.src

/** Steps with the arrow keys, which work on phones too (the phone image view has no prev/next buttons). */
async function arrow(key: 'ArrowLeft' | 'ArrowRight') {
  const listeners = vi.mocked(window.addEventListener).mock.calls.filter(call => call[0] === 'keydown').map(call => call[1] as (e: unknown) => void)
  expect(listeners.length).toBeGreaterThan(0)
  for (const listener of listeners) listener({ key, stopPropagation() {}, preventDefault() {} })
  await flush()
  await flush()
}

async function emitMoved(moved: Moved) {
  // Only the latest render's stub is mounted; earlier ones were replaced by re-renders.
  emitters.at(-1)!(moved)
  await flush()
  await flush()
}

for (const phone of [true, false]) {
  const label = phone ? 'phone' : 'desktop'
  const pathCls = phone ? 'mobile-details-path' : 'desktop-info-path'
  const bucketCls = phone ? 'mobile-folders-bucket' : 'desktop-info-bucket'

  it(label + ': moving the only image updates its displayed path and bucket, and selects the destination folder', async () => {
    const view = mountLightbox(phone)
    try {
      const only = source('a', '/storage/Camera', 'camera')
      open(0, [only])
      await flush()
      expect(text(view, pathCls)).toBe('/storage/Camera/a.jpg')
      storedImages.set('a', { path: '/storage/Trips/a.jpg', bucketId: 'trips' })
      await emitMoved({ id: 'a', destDir: '/storage/Trips', bucketId: 'trips' })
      const stored = fixture.store.lightbox.sources[0]
      expect(stored.path).toBe('/storage/Trips/a.jpg')
      expect(stored.data.path).toBe('/storage/Trips/a.jpg')
      expect(stored.data.bucketId).toBe('trips')
      expect(text(view, pathCls)).toBe('/storage/Trips/a.jpg')
      expect(text(view, bucketCls)).toBe('trips')
    } finally { view.unmount() }
  })

  it(label + ': moving stays on the moved image and shows its new path and destination bucket, without advancing', async () => {
    const view = mountLightbox(phone)
    try {
      open(0, [source('a', '/storage/Camera', 'camera'), source('b', '/storage/Camera', 'camera')])
      await flush()
      storedImages.set('a', { path: '/storage/Trips/a.jpg', bucketId: 'trips' })
      await emitMoved({ id: 'a', destDir: '/storage/Trips', bucketId: 'trips' })
      // No auto-advance: the same image stays displayed, now with its new path and bucket.
      expect(text(view, pathCls)).toBe('/storage/Trips/a.jpg')
      expect(text(view, bucketCls)).toBe('trips')
      const moved = fixture.store.lightbox.sources.find((s: ISource) => s.data.id === 'a')
      expect(moved.path).toBe('/storage/Trips/a.jpg')
      expect(moved.data.path).toBe('/storage/Trips/a.jpg')
      expect(moved.data.bucketId).toBe('trips')
      expect(moved.name).toBe('a.jpg')
      // Manual navigation still works, and coming back keeps the updated location.
      await arrow('ArrowRight')
      expect(text(view, pathCls)).toBe('/storage/Camera/b.jpg')
      await arrow('ArrowLeft')
      expect(text(view, pathCls)).toBe('/storage/Trips/a.jpg')
      expect(text(view, bucketCls)).toBe('trips')
    } finally { view.unmount() }
  })
}

it('leaves the current image alone and updates the moved image when the user navigated away while the move was running', async () => {
  const view = mountLightbox(true)
  try {
    open(0, [source('a', '/storage/Camera', 'camera'), source('b', '/storage/Camera', 'camera'), source('c', '/storage/Camera', 'camera')])
    await flush()
    await arrow('ArrowRight')
    expect(text(view, 'mobile-details-path')).toBe('/storage/Camera/b.jpg')
    storedImages.set('a', { path: '/storage/Trips/a.jpg', bucketId: 'trips' })
    await emitMoved({ id: 'a', destDir: '/storage/Trips', bucketId: 'trips' })
    expect(text(view, 'mobile-details-path')).toBe('/storage/Camera/b.jpg')
    expect(fixture.store.lightbox.sources[0].path).toBe('/storage/Trips/a.jpg')
  } finally { view.unmount() }
})

it('refreshes the image location after an undo moves it back', async () => {
  const view = mountLightbox(true)
  try {
    open(0, [source('a', '/storage/Trips', 'trips')])
    await flush()
    storedImages.set('a', { path: '/storage/Camera/a.jpg', bucketId: 'camera' })
    await emitMoved({ id: 'a' })
    expect(text(view, 'mobile-details-path')).toBe('/storage/Camera/a.jpg')
    expect(fixture.store.lightbox.sources[0].data.bucketId).toBe('camera')
  } finally { view.unmount() }
})

it('shows the stored name when the destination already had a file with the same name', async () => {
  const view = mountLightbox(true)
  try {
    open(0, [source('a', '/storage/Camera', 'camera')])
    await flush()
    storedImages.set('a', { path: '/storage/Trips/a (1).jpg', bucketId: 'trips' })
    await emitMoved({ id: 'a', destDir: '/storage/Trips', bucketId: 'trips' })
    expect(text(view, 'mobile-details-path')).toBe('/storage/Trips/a (1).jpg')
    expect(fixture.store.lightbox.sources[0].name).toBe('a (1).jpg')
    expect(text(view, 'mobile-folders-bucket')).toBe('trips')
  } finally { view.unmount() }
})

it('falls back to the destination folder and the picked bucket when the stored location cannot be read', async () => {
  const view = mountLightbox(true)
  try {
    open(0, [source('a', '/storage/Camera', 'camera')])
    await flush()
    vi.mocked(gqlFetch).mockRejectedValue(new Error('offline'))
    await emitMoved({ id: 'a', destDir: '/storage/Trips', bucketId: 'trips' })
    expect(text(view, 'mobile-details-path')).toBe('/storage/Trips/a.jpg')
    expect(text(view, 'mobile-folders-bucket')).toBe('trips')
  } finally { view.unmount() }
})
