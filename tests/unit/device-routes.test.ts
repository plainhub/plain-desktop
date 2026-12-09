import { afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { deviceRouteBase, deviceRouteId, deviceRoutePath } from '@/lib/device/route'

const a = '706c6169-8ed4-8fb1-b534-79c532096b42'
const b = '706c6169-f06a-88a1-8304-c9424749458d'

afterEach(() => vi.unstubAllGlobals())

it('switches only the device and preserves the page, query and fragment', () => {
  const path = `/${a}/audios?sort=name#playlist`
  expect(deviceRouteId(path)).toBe(a)
  expect(deviceRoutePath(path, b)).toBe(`/${b}/audios?sort=name#playlist`)
  expect(deviceRoutePath(path, '')).toBe('/audios?sort=name#playlist')
  expect(deviceRoutePath('/', b)).toBe(`/${b}/`)
  expect(deviceRouteId(`/s/${a}#token`)).toBe('')
  expect(deviceRouteId(`/${a}x/audios`)).toBe('')
})

it('uses one current base for ordinary routes without overriding an explicitly scoped link', () => {
  vi.stubGlobal('window', { location: { pathname: `/${a}/audios` } })
  expect(deviceRouteBase()).toBe(`/${a}`)
  expect(deviceRoutePath('/images')).toBe(`/${a}/images`)
  expect(deviceRoutePath(`/${b}/images`)).toBe(`/${b}/images`)
  expect(deviceRoutePath('/images', '')).toBe('/images')
})

it('syncs only windows on the same device without a window identifier or broadcast echo', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('window', { location: { pathname: `/${a}/audios` } })
  const { defineCrossWindowStore } = await import('@/lib/cross-window-store')
  const useStore = defineCrossWindowStore('route-target-test', {
    state: () => ({ counter: 0 }),
  }, { syncKeys: ['counter'] })
  setActivePinia(createPinia())
  const store = useStore()
  const sender = new BroadcastChannel('plain-web:store:route-target-test')
  const receive = vi.fn()
  sender.onmessage = receive
  try {
    sender.postMessage({ clientId: a, patch: { counter: 1 } })
    sender.postMessage({ clientId: b, patch: { counter: 2 } })
    const ack = new Promise<MessageEvent>(resolve => sender.addEventListener('message', resolve, { once: true }))
    await vi.waitFor(() => expect(store.counter).toBe(1))
    expect(receive).not.toHaveBeenCalled()
    store.counter = 3
    await nextTick()
    expect((await ack).data).toEqual({ clientId: a, patch: { counter: 3 } })
    expect(store.counter).toBe(3)
  } finally {
    sender.close()
  }
})
