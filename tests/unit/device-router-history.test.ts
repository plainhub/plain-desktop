import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/views/MainView.vue', () => ({ default: {} }))
vi.mock('@/views/audios/AudioPage.vue', () => ({ default: {} }))
vi.mock('@/views/audios/AudiosSidebar.vue', () => ({ default: {} }))
vi.mock('@/views/images/ImagesView.vue', () => ({ default: {} }))
vi.mock('@/views/images/ImagesSidebar.vue', () => ({ default: {} }))
vi.mock('@/views/login/LoginView.vue', () => ({ default: {} }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ syncRouteTab: vi.fn(), setActiveHome: vi.fn() }) }))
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

async function openDocument(path: string, base?: string, native = false) {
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
  vi.stubGlobal('__IS_TAURI__', native)
  vi.stubGlobal('location', location)
  vi.stubGlobal('history', history)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location, history, scrollX: 0, scrollY: 0, scrollTo: vi.fn() }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    getElementsByClassName: () => [],
    querySelector: (selector: string) => selector === 'base' && base ? { getAttribute: () => base } : null,
    createElement: () => ({}),
    documentElement: { style: {} },
    body: {},
  }))
  const { default: router } = await import('@/plugins/router')
  await router.push(router.options.history.location)
  return { router, location }
}

it.each([false, true])('keeps the explicit device base and request path on navigation (native: %s)', async native => {
  session.token = 'test-session'
  const { router, location } = await openDocument(`/${peer}/audios?sort=name#list`, '/ignored-base/', native)
  try {
    expect(router.currentRoute.value.fullPath).toBe('/audios?sort=name#list')
    expect(location.pathname).toBe(`/${peer}/audios`)
    const { getDeviceRequestPath } = await import('@/lib/api/device-path')
    expect(getDeviceRequestPath('/graphql')).toBe(native ? '/graphql' : `/proxy/${peer}/graphql`)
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

it('uses the document base for web routes without a device prefix', async () => {
  session.token = 'test-session'
  const base = '/usb-device/675adf64-5169-46c0-a2ef-192537f615c9'
  const { router, location } = await openDocument(`${base}/audios?sort=name#list`, `${base}/`)
  try {
    expect(router.currentRoute.value.fullPath).toBe('/audios?sort=name#list')
    expect(router.resolve('/images').href).toBe(`${base}/images`)
    await router.push('/images')
    expect(location.pathname).toBe(`${base}/images`)
  } finally { router.options.history.destroy() }
})
