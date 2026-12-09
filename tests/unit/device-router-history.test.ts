import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/views/MainView.vue', () => ({ default: {} }))
vi.mock('@/views/audios/AudiosView.vue', () => ({ default: {} }))
vi.mock('@/views/audios/AudiosSidebar.vue', () => ({ default: {} }))
vi.mock('@/views/images/ImagesView.vue', () => ({ default: {} }))
vi.mock('@/views/images/ImagesSidebar.vue', () => ({ default: {} }))
vi.mock('@/views/login/LoginView.vue', () => ({ default: {} }))
vi.mock('@/stores/main', () => ({}))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: {} }) }))
vi.mock('@/lib/device/login-peers', () => ({ findLoginPeer: () => undefined }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
const session = vi.hoisted(() => ({ token: 'test-session' }))
vi.mock('@/lib/device/current', () => ({ getCurrentAuthToken: () => session.token }))
vi.mock('@/plugins/i18n', () => ({ default: { global: { t: (key: string) => key } } }))

const peer = '706c6169-8ed4-8fb1-b534-79c532096b42'
const origin = 'https://fixture.invalid'

afterEach(() => {
  vi.runAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function openDocument(path: string) {
  vi.resetModules()
  vi.useFakeTimers()
  const location = new URL(path, origin)
  const history = {
    state: null as object | null,
    length: 1,
    scrollRestoration: 'auto',
    replaceState(state: object, _: string, href: string) {
      this.state = state
      if (href) location.href = href
    },
    pushState(state: object, _: string, href: string) {
      this.replaceState(state, _, href)
      this.length++
    },
  }
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('location', location)
  vi.stubGlobal('history', history)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location, history, scrollX: 0, scrollY: 0, scrollTo: vi.fn() }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    getElementsByClassName: () => [],
    querySelector: () => null,
    createElement: () => ({}),
    documentElement: { style: {} },
    body: {},
  }))
  const { default: router } = await import('@/plugins/router')
  await router.push(router.options.history.location)
  return { router, location }
}

it('opens a direct device link and keeps the same device on ordinary navigation', async () => {
  session.token = 'test-session'
  const { router, location } = await openDocument(`/${peer}/audios?sort=name#list`)
  try {
    expect(router.currentRoute.value.fullPath).toBe('/audios?sort=name#list')
    expect(location.pathname).toBe(`/${peer}/audios`)
    const { getDeviceRequestPath } = await import('@/lib/api/device-path')
    expect(getDeviceRequestPath('/graphql')).toBe(`/proxy/${peer}/graphql`)
    expect(router.resolve('/images').href).toBe(`/${peer}/images`)
    await router.push('/images')
    expect(location.pathname).toBe(`/${peer}/images`)
  } finally { router.options.history.destroy() }
})

it('keeps a device link in the same scope when login is required', async () => {
  session.token = ''
  const { router, location } = await openDocument(`/${peer}/audios`)
  try {
    expect(location.pathname).toBe(`/${peer}/login`)
    expect(router.currentRoute.value.query.redirect).toBe('/audios')
  } finally { router.options.history.destroy() }
})
