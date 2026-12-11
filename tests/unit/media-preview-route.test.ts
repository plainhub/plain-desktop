import { afterEach, expect, it, vi } from 'vitest'
import { computed, createRenderer, h, KeepAlive, reactive, ref } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { DataType } from '@/lib/data'
import { mediaPageKey } from '@/lib/media/preview-route'
import { useLightboxRoute } from '@/hooks/lightbox-route'
import { useFileLightbox } from '@/hooks/files'
import { useOpenMedia } from '@/hooks/open-media'
import { useMediaPreviewRoute } from '@/hooks/media-preview-route'
import { useShareNavigation } from '@/views/share/hooks/useShareNavigation'
import type { IImageItem } from '@/lib/interfaces'
import type { ILightBox } from '@/stores/temp'

const mock = vi.hoisted(() => ({ store: {} as { lightbox: ILightBox, urlTokenKey: null }, fetch: vi.fn() }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => mock.store }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: mock.fetch }))
vi.mock('@/lib/api/file', () => ({ getFileExtension: () => 'png', getFileName: (path: string) => path.split('/').at(-1), getFileId: () => 'session-file-id', getFileUrl: (id: string) => '/fs?id=' + id }))

const device = '706c6169-8ed4-8fb1-b534-79c532096b42'
const row = (id: string) => ({ id, path: '/private/folder/' + id + '.png', title: id + '.png', size: 32, fileId: 'session-token' }) as IImageItem
const renderer = createRenderer<object, object>({
  insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
})
let unmount: (() => void) | undefined
afterEach(() => { unmount?.(); unmount = undefined; mock.fetch.mockReset() })

async function mount(kind: DataType.IMAGE | DataType.VIDEO | 'files' | 'share', query: string, pending = false) {
  const path = kind === 'share' ? '/s/share' : kind === 'files' ? '/files' : kind === DataType.IMAGE ? '/images' : '/videos'
  mock.store = reactive({ lightbox: { sources: [], index: -1, visible: false, readOnly: false }, urlTokenKey: null })
  const items = ref([row('a'), row('b')].map(item => ({ ...item, name: item.title, isDir: false })))
  const loading = ref(pending)
  let select!: (index: number) => void
  let navigate!: (path: string) => void
  const setups = vi.fn()
  const View = { setup() {
    setups()
    if (kind === 'files') {
      const open = useFileLightbox(items as any)
      select = index => open(items.value[index] as any)
    } else if (kind === 'share') {
      const { currentPath, navigateTo } = useShareNavigation(ref('Share'))
      navigate = navigateTo
      select = useOpenMedia(computed(() => [{
        path: currentPath.value + '/private.jpg', name: 'private.jpg', src: '/guest?id=opaque-credential', durationMs: 0, size: 32,
      }]), { readOnly: true }).open
    } else select = useMediaPreviewRoute(kind, items, loading, () => false)
    return () => null
  } }
  const router = createRouter({
    history: createMemoryHistory('/' + device),
    routes: [{ path, component: View, meta: { group: path.slice(1) } }, { path: '/other', component: { render: () => null } }],
  })
  await router.push(path + query)
  const app = renderer.createApp({ setup() { useLightboxRoute(); return () => h(RouterView, null, {
    default: ({ Component, route }: any) => h(KeepAlive, null, () => h(Component, { key: mediaPageKey(route) })),
  }) } })
  app.use(router)
  await router.isReady()
  app.mount({})
  unmount = () => app.unmount()
  return { router, loading, setups, path, open: (index: number) => select(index), navigate: (path: string) => navigate(path) }
}

it.each([DataType.IMAGE, DataType.VIDEO] as const)('%s keeps the device, filter and mounted list through open, next, close and forward', async kind => {
  const { router, open, path, setups } = await mount(kind, '?page=3&q=filter#list')
  const url = (id?: string) => path + '?page=3&q=filter' + (id ? '&preview=' + id : '') + '#list'
  const expectRoute = (id?: string) => vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(url(id)))

  open(0)
  await expectRoute('a')
  await vi.waitFor(() => expect(mock.store.lightbox.visible).toBe(true))
  expect(router.resolve(url('a')).href).toBe('/' + device + url('a'))
  mock.store.lightbox.onNavigate?.(mock.store.lightbox.sources[1])
  await expectRoute('b')
  mock.store.lightbox.onNavigate?.()
  await expectRoute()
  expect(mock.store.lightbox.visible).toBe(false)
  router.forward()
  await expectRoute('b')
  await vi.waitFor(() => expect(mock.store.lightbox.index).toBe(1))
  expect(setups).toHaveBeenCalledOnce()
  expect(mock.fetch).not.toHaveBeenCalled()
})

it('looks up an off-page media ID only after the initial list resolves, and closes a direct link in-place', async () => {
  mock.fetch.mockResolvedValue({ data: { images: [row('outside')] } })
  const { router, loading, setups } = await mount(DataType.IMAGE, '?q=filter&preview=outside', true)
  await Promise.resolve()
  expect(mock.fetch).not.toHaveBeenCalled()
  loading.value = false
  await vi.waitFor(() => expect(mock.store.lightbox.sources[0]?.data.id).toBe('outside'))
  expect(mock.fetch).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
    query: 'ids:"outside"', offset: 0, limit: 1, sortBy: 'TAKEN_AT_DESC',
  })
  mock.store.lightbox.onNavigate?.()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/images?q=filter'))
  expect(setups).toHaveBeenCalledOnce()
})

it('does not reopen a preview after navigating away during its lookup', async () => {
  let reply!: (value: unknown) => void
  mock.fetch.mockReturnValue(new Promise(resolve => { reply = resolve }))
  const { router } = await mount(DataType.VIDEO, '?preview=outside')
  await vi.waitFor(() => expect(mock.fetch).toHaveBeenCalledOnce())
  await router.push('/other')
  reply({ data: { videos: [row('outside')] } })
  await Promise.resolve()
  expect(mock.store.lightbox.visible).toBe(false)
})

it('uses the same controller in Files without exposing paths or reloading the page', async () => {
  const { router, open, setups } = await mount('files', '?q=folder&page=2')
  open(0)
  await vi.waitFor(() => expect(router.currentRoute.value.query.preview).toMatch(/^[a-f0-9]{64}$/))
  expect(router.currentRoute.value.fullPath).not.toContain('private')
  expect(router.currentRoute.value.query).toMatchObject({ q: 'folder', page: '2' })
  const link = router.currentRoute.value.fullPath
  router.back()
  await vi.waitFor(() => expect(mock.store.lightbox.visible).toBe(false))
  router.forward()
  await vi.waitFor(() => expect(mock.store.lightbox.visible).toBe(true))
  expect(setups).toHaveBeenCalledOnce()
  unmount?.()
  await mount('files', link.split('?')[1] ? '?' + link.split('?')[1] : '')
  await vi.waitFor(() => expect(mock.store.lightbox.visible).toBe(true))
  expect(mock.store.lightbox.sources[mock.store.lightbox.index]?.path).toBe('/private/folder/a.png')
})

it('updates a shared preview without exposing resource credentials or overwriting the share fragment', async () => {
  const { router, open } = await mount('share', '#share-token')
  open(0)
  await vi.waitFor(() => expect(router.currentRoute.value.query.preview).toMatch(/^[a-f0-9]{64}$/))
  expect(router.currentRoute.value.hash).toBe('#share-token')
  expect(router.currentRoute.value.fullPath).not.toMatch(/private|opaque-credential/)
  expect(mock.store.lightbox.readOnly).toBe(true)
})

it('restores a nested share directory and its open image on a fresh load', async () => {
  const { router, open, navigate } = await mount('share', '#share-token')
  navigate('/fixture/subfolder')
  await vi.waitFor(() => expect(router.currentRoute.value.query.dir).toBe('/fixture/subfolder'))
  open(0)
  await vi.waitFor(() => expect(mock.store.lightbox.visible).toBe(true))
  await vi.waitFor(() => expect(router.currentRoute.value.query.preview).toBeTruthy())
  const url = router.currentRoute.value.fullPath.slice('/s/share'.length)
  unmount?.()
  await mount('share', url)
  await vi.waitFor(() => {
    expect(mock.store.lightbox.visible).toBe(true)
    expect(mock.store.lightbox.sources[mock.store.lightbox.index]?.path).toBe('/fixture/subfolder/private.jpg')
  })
})
