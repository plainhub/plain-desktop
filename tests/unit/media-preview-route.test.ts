import { afterEach, expect, it, vi } from 'vitest'
import { computed, createRenderer, h, KeepAlive, nextTick, reactive, ref } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { mediaPlayHistoryGQL } from '@/lib/api/query'
import { resourceId } from '@/lib/api/resource-link'
import { DataType } from '@/lib/data'
import { mediaPageKey } from '@/lib/media/preview-route'
import { useLightboxRoute } from '@/hooks/lightbox-route'
import { useFileLightbox } from '@/hooks/files'
import { useOpenMedia } from '@/hooks/open-media'
import { useMediaPreviewRoute } from '@/hooks/media-preview-route'
import { useShareNavigation } from '@/views/share/hooks/useShareNavigation'
import type { IImageItem } from '@/lib/interfaces'
import type { ILightBox } from '@/stores/temp'

const mock = vi.hoisted(() => ({
  store: {} as { lightbox: ILightBox, urlTokenKey: Uint8Array },
  fetch: vi.fn(),
  positions: vi.fn(async (..._args: unknown[]) => ({ data: { mediaPlayHistory: [] as { mediaId: string; positionMs: number }[] } })),
  error: vi.fn(),
}))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: mock.error }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => mock.store }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: (doc: string, ...args: unknown[]) =>
  doc === mediaPlayHistoryGQL ? mock.positions(...args) : mock.fetch(doc, ...args) }))
vi.mock('@/lib/api/file', () => ({ getFileExtension: () => 'png', getFileName: (path: string) => path.split('/').at(-1), getFileId: () => 'session-file-id', getFileUrl: (id: string) => '/fs?id=' + id }))

vi.mock('@/lib/device/client-id', () => ({ getDesktopClientId: () => 'fixture' }))
const key = new Uint8Array(32).fill(9)
const token = (id: string, client = 'fixture') => resourceId(key, { mode: 'c', id: client }, { type: 'MEDIA', id })
const device = '706c6169-8ed4-8fb1-b534-79c532096b42'
const row = (id: string) => ({ id, path: '/private/folder/' + id + '.png', title: id + '.png', size: 32, fileId: token(id) }) as IImageItem
const renderer = createRenderer<object, object>({
  insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
})
let unmount: (() => void) | undefined
afterEach(() => { unmount?.(); unmount = undefined; mock.fetch.mockReset(); mock.positions.mockReset(); mock.error.mockReset() })

async function mount(kind: DataType.IMAGE | DataType.VIDEO | 'files' | 'share' | 'chat', query: string, pending = false) {
  const path = kind === 'chat' ? '/chat' : kind === 'share' ? '/s/share' : kind === 'files' ? '/files' : kind === DataType.IMAGE ? '/images' : '/videos'
  mock.store = reactive({ lightbox: { sources: [], index: -1, visible: false, readOnly: false }, urlTokenKey: key })
  const items = ref([row('a'), row('b')].map(item => ({ ...item, name: item.title, isDir: false })))
  const initial = items.value
  if (kind === DataType.VIDEO) items.value = []
  const loading = ref(pending || kind === DataType.VIDEO)
  let select!: (index: number) => void
  let navigate!: (path: string) => void
  const setups = vi.fn()
  const View = { setup() {
    setups()
    if (kind === 'chat') {
      const { open } = useOpenMedia()
      select = index => open(index, [{ name: 'same.png', path: 'blob:fixture', src: 'blob:fixture', size: 12, durationMs: 0, isFromChat: true }], true)
    } else if (kind === 'files') {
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
  if (kind === DataType.VIDEO) {
    items.value = initial
    loading.value = pending
    await nextTick()
  }
  unmount = () => app.unmount()
  return { router, loading, setups, path, items, open: (index: number) => select(index), navigate: (path: string) => navigate(path) }
}

it('keeps the chat and its pending attachment mounted across preview, close and browser back', async () => {
  const query = '?id=' + encodeURIComponent('chat/id+value==') + '&message=target'
  const { router, open, setups } = await mount('chat', query)
  for (const close of [() => mock.store.lightbox.onNavigate?.(), () => router.back()]) {
    open(0)
    await vi.waitFor(() => expect(router.currentRoute.value.query.preview).toBeTruthy())
    await nextTick()
    expect(setups).toHaveBeenCalledOnce()
    expect(mock.store.lightbox.visible).toBe(true)
    expect(mock.store.lightbox.sources[0]?.src).toBe('blob:fixture')
    close()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/chat' + query))
    expect(mock.store.lightbox.visible).toBe(false)
    expect(setups).toHaveBeenCalledOnce()
  }
})

it.each([DataType.IMAGE, DataType.VIDEO] as const)('%s keeps the device, filter and mounted list through open, next, close and forward', async kind => {
  const { router, open, path, setups, items } = await mount(kind, '?page=3&q=filter#list')
  const [first, second] = items.value.map(item => item.fileId.slice('c.fixture.'.length))
  const url = (id?: string) => path + '?page=3&q=filter' + (id ? '&preview=' + id : '') + '#list'
  const expectRoute = (id?: string) => vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(url(id)))

  open(0)
  await expectRoute(first)
  await vi.waitFor(() => expect(mock.store.lightbox.visible).toBe(true))
  expect(router.resolve(url(first)).href).toBe('/' + device + url(first))
  mock.store.lightbox.onNavigate?.(mock.store.lightbox.sources[1])
  await expectRoute(second)
  mock.store.lightbox.onNavigate?.()
  await expectRoute()
  expect(mock.store.lightbox.visible).toBe(false)
  router.forward()
  await expectRoute(second)
  await vi.waitFor(() => expect(mock.store.lightbox.index).toBe(1))
  expect(setups).toHaveBeenCalledOnce()
  expect(mock.fetch).not.toHaveBeenCalled()
})

it('looks up an off-page media ID only after the initial list resolves, and closes a direct link in-place', async () => {
  mock.fetch.mockResolvedValue({ data: { images: [row('outside')] } })
  const { router, loading, setups } = await mount(DataType.IMAGE, '?q=filter&preview=' + token('outside').split('.')[2], true)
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
  const { router } = await mount(DataType.VIDEO, '?preview=' + token('outside').split('.')[2])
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

it('restores a video from a fresh list with different ciphertext', async () => {
  const { items } = await mount(DataType.VIDEO, '?preview=' + token('b').split('.')[2])
  await vi.waitFor(() => expect(mock.store.lightbox.index).toBe(1))
  expect(mock.store.lightbox.sources[1].data.id).toBe(items.value[1].id)
  expect(mock.fetch).not.toHaveBeenCalled()
})

it.each([
  'a', '123456', token('a', 'other').split('.')[2], token('a'), token('a').split('.')[2] + 'x',
  resourceId(key, { mode: 'c', id: 'fixture' }, { type: 'FILE', id: 'a' }).split('.')[2],
])('rejects invalid media previews without lookup (%#)', async value => {
  await mount(DataType.VIDEO, '?preview=' + value)
  await nextTick()
  expect(mock.store.lightbox.visible).toBe(false)
  expect(mock.fetch).not.toHaveBeenCalled()
})

it('extends an open preview with pages loaded after it was opened', async () => {
  const { items, open, router } = await mount(DataType.IMAGE, '')
  open(0)
  await vi.waitFor(() => expect(router.currentRoute.value.query.preview).toBeTruthy())
  expect(mock.store.lightbox.sources.map(source => source.data.id)).toEqual(['a', 'b'])
  items.value = [...items.value, { ...row('c'), name: 'c.png', isDir: false }]
  await nextTick()
  expect(mock.store.lightbox.sources.map(source => source.data.id)).toEqual(['a', 'b', 'c'])
})

it('requests positions once per new video batch and ignores a deactivated page', async () => {
  let reply!: (result: Awaited<ReturnType<typeof mock.positions>>) => void
  mock.positions.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
  const { items, open, router } = await mount(DataType.VIDEO, '')
  expect(mock.positions).toHaveBeenCalledExactlyOnceWith({ query: 'type:VIDEO ids:"a,b"', offset: 0, limit: 2 }, { fresh: true })
  open(0)
  await vi.waitFor(() => expect(router.currentRoute.value.query.preview).toBeTruthy())
  expect(mock.positions).toHaveBeenCalledOnce()
  items.value = [...items.value, { ...row('c'), name: 'c.mp4', isDir: false }]
  await nextTick()
  expect(mock.positions).toHaveBeenLastCalledWith({ query: 'type:VIDEO ids:"c"', offset: 0, limit: 1 }, { fresh: true })
  await router.push('/other')
  await nextTick()
  reply({ data: { mediaPlayHistory: [{ mediaId: 'a', positionMs: 500 }] } })
  await nextTick()
  expect(items.value[0]).not.toHaveProperty('positionMs')
  await router.push('/videos')
  await nextTick()
  expect(mock.positions).toHaveBeenCalledTimes(2)
  items.value = []
  await nextTick()
  expect(mock.positions).toHaveBeenCalledTimes(2)
})

it('does not query video history on an image list', async () => {
  await mount(DataType.IMAGE, '')
  expect(mock.positions).not.toHaveBeenCalled()
})

it('reports a failed position batch without blocking video selection or retrying on click', async () => {
  const error = new Error('history unavailable')
  mock.positions.mockRejectedValueOnce(error)
  const { open } = await mount(DataType.VIDEO, '')
  open(1)
  await nextTick()
  expect(mock.error).toHaveBeenCalledExactlyOnceWith(error)
  expect(mock.store.lightbox).toMatchObject({ visible: true, index: 1 })
  expect(mock.positions).toHaveBeenCalledOnce()
})

it('does not replace newer progress with a delayed batch result', async () => {
  let reply!: (result: Awaited<ReturnType<typeof mock.positions>>) => void
  mock.positions.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
  const { open } = await mount(DataType.VIDEO, '')
  open(0)
  const video = mock.store.lightbox.sources[0].data
  video.positionMs = 8000
  reply({ data: { mediaPlayHistory: [{ mediaId: 'a', positionMs: 2000 }] } })
  await nextTick()
  expect(video.positionMs).toBe(8000)
})
