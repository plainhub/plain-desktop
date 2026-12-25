import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, h, nextTick, reactive, ref } from 'vue'

const queue = vi.hoisted(() => ({ refetch: vi.fn(), stop: vi.fn(), subscribe: vi.fn() }))
const fixture = vi.hoisted(() => ({ store: null as any, remote: null as any, handle: null as any, replace: vi.fn(), requiresDeveloperMode: false, path: '/', stateKey: 'main_state:test' as string | undefined, route: null as any }))
vi.mock('@/stores/main', () => ({ useMainStore: () => fixture.store }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref(null), urlTokenKey: ref(null) }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('vue-router', () => ({ useRouter: () => ({ currentRoute: fixture.route ?? ref({ fullPath: fixture.path, path: fixture.path, query: {}, matched: [], meta: { requiresDeveloperMode: fixture.requiresDeveloperMode } }), replace: fixture.replace }) }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/api/api', () => ({ setUrlToken: vi.fn() }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: { subscribe: (field: string, ...args: unknown[]) => {
  if (field !== 'audioQueueChanged') return vi.fn()
  queue.subscribe(...args)
  return queue.stop
} } }))
vi.mock('@/lib/api/query', () => ({ appGQL: '', initQuery: (options: any) => { fixture.handle = options.handle; return { refetch: vi.fn() } } }))
vi.mock('@/lib/api/file', () => ({ initMediaFileIds: vi.fn(), tokenToKey: vi.fn() }))
vi.mock('@/plugins/eventbus', () => ({ default: { on: vi.fn(), off: vi.fn() } }))
vi.mock('@/lib/device/current', () => ({ getMainStateKey: () => fixture.stateKey }))
vi.mock('@/hooks/audio-playlist-store', () => ({ useAudioPlaylistStore: () => ({ refetch: queue.refetch }) }))
vi.mock('@/components/modal', () => ({ openModal: vi.fn() }))
vi.mock('@/views/chat/PairingRequestModal.vue', () => ({ default: {} }))
vi.mock('@/lib/media/library-updates', () => ({ subscribeMediaLibraryUpdates: () => vi.fn() }))
vi.mock('@/hooks/remote-prefs', () => ({ useRemotePrefs: () => fixture.remote }))
import { useMainView } from '@/hooks/main-view'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); fixture.requiresDeveloperMode = false; fixture.path = '/'; fixture.replace.mockClear(); fixture.stateKey = 'main_state:test'; fixture.route = null })

it('refreshes the shared queue on attachment, push and reconnect and releases it on unmount', () => {
  fixture.stateKey = undefined
  vi.stubGlobal('window', new EventTarget())
  fixture.store = { $state: reactive({}) }
  fixture.remote = ref(false)
  const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  const app = renderer.createApp({ setup() { useMainView(); return () => null } })
  app.mount({})
  try {
    const [changed, , attached] = queue.subscribe.mock.calls.at(-1)!
    expect(queue.refetch).not.toHaveBeenCalled()
    attached()
    changed(true)
    attached()
    expect(queue.refetch).toHaveBeenCalledTimes(3)
  } finally {
    app.unmount()
  }
  expect(queue.stop).toHaveBeenCalledTimes(1)
})

it.each([false, true])('saves the latest view and sort synchronously on pagehide with remote prefs %s', async remote => {
  vi.useFakeTimers()
  const values = new Map<string, string>()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) })
  fixture.store = { $state: reactive({ imagesCardView: false, fileSortBy: 'NAME_ASC', homeFeatures: ['FILES'], railFeatures: ['chat'], uploadDirs: { images: '/pictures' }, chatTexts: { local: 'draft' }, searchHistory: { files: ['query'] } }) }
  fixture.remote = ref(remote)
  const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  const app = renderer.createApp({ setup() { useMainView(); return () => null } })
  app.mount({})
  try {
    fixture.store.$state.imagesCardView = true
    fixture.store.$state.fileSortBy = 'NAME_DESC'
    await nextTick()
    expect(values.has('main_state:test')).toBe(false)
    window.dispatchEvent(new Event('pagehide'))
    expect(values.has('main_state:test')).toBe(true)
    const saved = JSON.parse(values.get('main_state:test')!)
    expect(saved).toEqual({ imagesCardView: true, fileSortBy: 'NAME_DESC' })
  } finally { app.unmount() }
  values.clear()
  window.dispatchEvent(new Event('pagehide'))
  expect(values.size).toBe(0)
})

it.each([
  ...['imageSortBy', 'videoSortBy', 'docSortBy'].flatMap(field => [
    ...['DATE_DESC', 'DATE_ASC', 'TITLE_ASC', 1, null, ...(field === 'docSortBy' ? ['TAKEN_AT_DESC'] : [])].map(value => [field, value, 'UPDATED_AT_DESC']),
    ...['UPDATED_AT_ASC', 'UPDATED_AT_DESC', 'SIZE_ASC', 'SIZE_DESC', 'NAME_ASC', 'NAME_DESC', ...(field === 'docSortBy' ? [] : ['TAKEN_AT_DESC'])].map(value => [field, value, value]),
  ]),
  ...['DATE_DESC', 'DATE_ASC', 'NAME_ASC', 'TAKEN_AT_DESC', 1, null].map(value => ['audioSortBy', value, 'UPDATED_AT_DESC']),
  ...['UPDATED_AT_ASC', 'UPDATED_AT_DESC', 'SIZE_ASC', 'SIZE_DESC', 'TITLE_ASC', 'TITLE_DESC'].map(value => ['audioSortBy', value, value]),
])('restores persisted %s value %s as %s before queries can use it', async (field, stored, expected) => {
  const values = new Map([['main_state:test', JSON.stringify({ [field as string]: stored, imagesCardView: true })]])
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) })
  fixture.store = { $state: reactive({ [field as string]: 'UPDATED_AT_DESC', imagesCardView: false }) }
  fixture.remote = ref(false)
  const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  const app = renderer.createApp({ setup() { useMainView(); return () => null } })
  app.mount({})
  try {
    expect(fixture.store.$state[field as string]).toBe(expected)
    window.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(values.get('main_state:test')!)[field as string]).toBe(expected)
    expect(fixture.store.$state.imagesCardView).toBe(true)
  } finally { app.unmount() }
})

it.each([[true, false, true], [false, true, false], [false, false, true]])(
  'keeps a developer page for debug=%s developerMode=%s; redirect=%s',
  (debug, developerMode, redirect) => {
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
    fixture.store = { $state: reactive({}) }
    fixture.remote = ref(false)
    fixture.requiresDeveloperMode = true
    const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
    const app = renderer.createApp({ setup() { useMainView(); return () => null } })
    app.mount({})
    try {
      fixture.handle({ app: { debug, developerMode, urlToken: 'fixture-token' } }, '')
      expect(fixture.replace.mock.calls).toEqual(redirect ? [['/settings/device-info']] : [])
    } finally { app.unmount() }
  },
)

it.each([undefined, 'main_state:server'])('keeps persistence bound to the identity at view creation: %s', key => {
  vi.useFakeTimers()
  fixture.stateKey = key
  const values = new Map<string, string>()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) })
  fixture.store = { $state: reactive({ imagesCardView: false }) }
  fixture.remote = ref(false)
  const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  const app = renderer.createApp({ setup() { useMainView(); return () => null } })
  app.mount({})
  try {
    fixture.stateKey = 'main_state:other-device'
    window.dispatchEvent(new Event('pagehide'))
    expect([...values.keys()]).toEqual(key ? [key] : [])
  } finally { app.unmount() }
})

it('ignores upload directories in browser state', () => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ uploadDirs: { images: '/old' } }), setItem: vi.fn() })
  fixture.store = { $state: reactive({ uploadDirs: {} }) }
  fixture.remote = ref(false)
  const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  const app = renderer.createApp({ setup() { useMainView(); return () => null } })
  app.mount({})
  try { expect(fixture.store.$state.uploadDirs).toEqual({}) } finally { app.unmount() }
})

it.each([['/terminal', false], ['/files', true], ['/images', true]])(
  'keeps page-specific search on %s only when supported',
  (path, pageSearch) => {
    fixture.path = path
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
    fixture.store = { $state: reactive({}) }
    fixture.remote = ref(false)
    const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
    const app = renderer.createApp({ setup() {
      expect(useMainView().showHeaderSearch.value).toBe(pageSearch)
      return () => null
    } })
    app.mount({})
    app.unmount()
  },
)

it('starts a right drag at the displayed width when the saved width exceeds available space', () => {
  fixture.stateKey = undefined
  vi.stubGlobal('window', new EventTarget())
  fixture.store = { $state: reactive({}), quickContentWidth: 1200 }
  fixture.remote = ref(false)
  const handle = new EventTarget()
  const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({ clientWidth: 536 }), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  const app = renderer.createApp({
    setup() {
      const { resizeWidth } = useMainView()
      handle.addEventListener('mousedown', resizeWidth)
      return () => h('div', { ref: 'quickContent' })
    },
  })
  app.mount({})
  try {
    handle.dispatchEvent(Object.assign(new Event('mousedown'), { clientX: 664, button: 0, buttons: 1 }))
    window.dispatchEvent(Object.assign(new Event('mousemove'), { clientX: 696, buttons: 1 }))
    expect(fixture.store.quickContentWidth).toBe(504)
  } finally {
    window.dispatchEvent(new Event('mouseup'))
    app.unmount()
  }
})


it('reuses feed, note and SMS sidebars across filters without changing other sidebar cache keys', () => {
  fixture.stateKey = undefined
  vi.stubGlobal('window', new EventTarget())
  fixture.store = { $state: reactive({}) }
  fixture.remote = ref(false)
  fixture.route = ref({ path: '/feeds', matched: [{ path: '/feeds' }], meta: { group: 'feeds' }, query: {} })
  const renderer = createRenderer<any, any>({ insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}), setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn() })
  let key!: ReturnType<typeof useMainView>['getSidebar2CacheKey']
  const app = renderer.createApp({ setup() { key = useMainView().getSidebar2CacheKey; return () => null } })
  app.mount({})
  try {
    const all = key()
    fixture.route.value.query = { q: 'bbc' }
    expect(key()).toBe(all)
    fixture.route.value.matched = [{ path: '/feeds/:feedId/entries/:id' }]
    expect(key()).not.toBe(all)
    fixture.route.value = { path: '/notes', matched: [{ path: '/notes' }], meta: { group: 'notes' }, query: {} }
    const notes = key()
    fixture.route.value.query = { q: 'tag' }
    expect(key()).toBe(notes)
    fixture.route.value = { path: '/messages', matched: [{ path: '/messages' }], meta: { group: 'messages' }, query: {} }
    const messages = key()
    fixture.route.value.query = { q: 'inbox' }
    expect(key()).toBe(messages)
    fixture.route.value.matched = [{ path: '/messages/archived' }]
    expect(key()).not.toBe(messages)
    fixture.route.value = { path: '/contacts', matched: [{ path: '/contacts' }], meta: { group: 'contacts' }, query: {} }
    const contacts = key()
    fixture.route.value.query = { q: 'tag' }
    expect(key()).not.toBe(contacts)
  } finally { app.unmount() }
})
