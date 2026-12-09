import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, ref, ssrContextKey } from 'vue'

const fixture = vi.hoisted(() => ({ source: undefined as any, owner: undefined as any, invoke: vi.fn(), close: vi.fn(), clearUndo: vi.fn(), undoLast: vi.fn(), prompt: vi.fn(), count: 0 }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: fixture.invoke }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: async () => 'document' }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => false }))
vi.mock('@/lib/device/client-id', () => ({ getRemoteClientId: () => '706c6169-89f1-81c6-8bc7-6b67c2ffa178' }))
vi.mock('@/lib/device/login-peers', () => ({ getLoginPeerRevision: () => 0 }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/lib/api/file', () => ({ getFileName: (path: string) => path }))
vi.mock('@/hooks/lightbox', async () => {
  const { ref } = await import('vue')
  return {
    useLightboxState: () => ({ current: ref(fixture.source), tempStore: { lightbox: { readOnly: false, visible: true } }, imageViewQuality: ref('original') }),
    useLightboxQueries: () => ({}), useLightboxTransform: () => ({}),
    useLightboxNavigation: () => ({ closeDialog: fixture.close }),
    useLightboxFileActions: () => ({}), useLightboxEvents: () => ({}), useLightboxMouseTouch: () => ({}),
  }
})
vi.mock('@/hooks/organize-undo', () => ({ useOrganizeUndo: () => ({ count: ref(fixture.count), clear: fixture.clearUndo, undoLast: fixture.undoLast }) }))
vi.mock('@/components/modal', () => ({ promptModal: fixture.prompt }))
vi.mock('@/components/lightbox/LightboxMoveToFolders.vue', () => ({ default: {} }))
vi.mock('@/components/lightbox/OrganizeConfirmModal.vue', () => ({ default: {} }))
import { createNativeResourceOwner } from '@/hooks/native-resource-url'
import Lightbox from '@/components/lightbox/lightbox.vue'
Lightbox.render = () => null
const renderer = createRenderer<object, object>({
  insert: vi.fn(), remove: vi.fn(), createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  setText: vi.fn(), setElementText: vi.fn(), parentNode: () => null, nextSibling: () => null, patchProp: vi.fn(),
})
let unmount: (() => void) | undefined
afterEach(() => { unmount?.(); vi.unstubAllGlobals(); vi.clearAllMocks(); fixture.count = 0 })

it('captures the native peer reference for a popup before releasing the lightbox owner', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  fixture.invoke.mockImplementation(async (command: string) => command === 'native_resource_open'
    ? { id: 'shared', url: 'plain-resource://file/shared', size: 4, name: 'image.png', mime: 'image/png', inlineAllowed: true } : true)
  fixture.owner = createNativeResourceOwner()
  fixture.source = { src: await fixture.owner.url('/peer/image.png'), path: '/peer/image.png', name: 'image.png', size: 4, durationMs: 0 }
  fixture.close.mockImplementation(() => { void fixture.owner.dispose(); fixture.source.src = '' })
  const app = renderer.createApp(Lightbox)
  app.provide('isPhone', false); app.provide('isTablet', false); app.provide(ssrContextKey, { modules: new Set() })
  const component = app.mount({}) as any; unmount = () => app.unmount()
  await component.$.setupState.onOpenInWindow()
  const calls = fixture.invoke.mock.calls
  const activate = calls.findIndex(([command]) => command === 'media_preview_activate')
  const close = calls.findIndex(([command]) => command === 'native_resource_close')
  expect(activate).toBeGreaterThan(-1)
  expect(close).toBeGreaterThan(activate)
  const url = new URL(calls[activate][1].path, 'https://fixture.invalid')
  expect(url.pathname).toBe('/706c6169-89f1-81c6-8bc7-6b67c2ffa178/media-preview')
  expect(url.searchParams.get('path')).toBe('/peer/image.png')
  expect(url.searchParams.has('src')).toBe(false)
})

it('keeps single-step undo but closes an edited lightbox without prompting', () => {
  fixture.count = 2
  fixture.close.mockImplementation(() => {})
  const handlers = new Map<string, (event: KeyboardEvent) => void>()
  vi.stubGlobal('window', {
    addEventListener: (name: string, handler: (event: KeyboardEvent) => void) => handlers.set(name, handler),
    removeEventListener: vi.fn(),
  })
  const app = renderer.createApp(Lightbox)
  app.provide('isPhone', false); app.provide('isTablet', false); app.provide(ssrContextKey, { modules: new Set() })
  const component = app.mount({}) as any; unmount = () => app.unmount()
  const event = { key: 'z', metaKey: true, preventDefault: vi.fn() } as unknown as KeyboardEvent

  handlers.get('keydown')?.(event)
  expect(fixture.undoLast).toHaveBeenCalledOnce()
  component.$.setupState.onCloseDialog()
  expect(fixture.prompt).not.toHaveBeenCalled()
  expect(fixture.clearUndo).toHaveBeenCalledOnce()
  expect(fixture.close).toHaveBeenCalledOnce()
  expect(fixture.undoLast).toHaveBeenCalledOnce()
})
