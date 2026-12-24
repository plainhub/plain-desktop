import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as browser from '@/lib/prefs/browser'
import * as appearance from '@/lib/prefs/appearance'
import { getCurrentMode, changeColor, changeColorMode } from '@/lib/theme'
import macosBackground from '../../../src-tauri/capabilities/macos-window-background.json'

const mock = vi.hoisted(() => ({
  get: vi.fn(), set: vi.fn(), load: vi.fn(), sync: vi.fn(), getWindow: vi.fn(), setBackgroundColor: vi.fn(),
}))
vi.mock('@/lib/prefs/core', () => ({ get: mock.get, set: mock.set }))
vi.mock('@/plugins/i18n', () => ({ loadLocaleMessages: mock.load, syncLocaleFromPrefs: mock.sync }))
vi.mock('@/plugins/eventbus.js', () => ({ default: { emit: vi.fn() } }))
vi.mock('@tauri-apps/api/webviewWindow', () => ({ getCurrentWebviewWindow: mock.getWindow }))

let storage: Map<string, string>
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('__IS_TAURI__', false)
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  })
  vi.stubGlobal('document', { documentElement: { classList: { add: vi.fn(), remove: vi.fn() } } })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('navigator', { userAgent: 'Macintosh' })
  vi.stubEnv('VITE_MAC_APP_STORE', '')
  vi.stubGlobal('getComputedStyle', vi.fn(() => ({ getPropertyValue: () => '#eeecfc' })))
  mock.getWindow.mockReturnValue({ label: 'main', setBackgroundColor: mock.setBackgroundColor })
  mock.setBackgroundColor.mockResolvedValue(undefined)
  mock.set.mockResolvedValue(undefined)
})
afterEach(async () => { await vi.dynamicImportSettled(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it.each(['USE_DEVICE_THEME', 'ON', 'OFF'] as const)('keeps browser theme %s and language independent of Core preferences', async (value) => {
  mock.get.mockReturnValue('ON')
  changeColorMode(value)
  await appearance.set('locale', 'fr')
  expect(storage.get('dark_theme')).toBe(value)
  await appearance.apply()
  expect(getCurrentMode()).toBe(value)
  expect(value === 'ON' ? document.documentElement.classList.add : document.documentElement.classList.remove).toHaveBeenCalledWith('dark')
  expect(mock.load).toHaveBeenCalledWith('fr')
  expect(mock.get).not.toHaveBeenCalled()
  expect(mock.set).not.toHaveBeenCalled()
  browser.clear(appearance.APPEARANCE_KEYS)
  expect(appearance.get('locale', '')).toBe('fr')
})

it('uses Desktop Core preferences without reading browser appearance values', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  storage.set('dark_theme', 'OFF')
  mock.get.mockReturnValue('ON')
  mock.set.mockResolvedValue(undefined)
  expect(getCurrentMode()).toBe('ON')
  changeColorMode('USE_DEVICE_THEME')
  expect(mock.set).toHaveBeenCalledWith('dark_theme', 'USE_DEVICE_THEME')
  expect(storage.get('dark_theme')).toBe('OFF')
  await appearance.set('locale', 'ja')
  expect(mock.set).toHaveBeenCalledWith('locale', 'ja')
  expect(storage.has('locale')).toBe(false)
})

it('recomputes automatic theme from the system without persisting its resolved color', async () => {
  await appearance.set('dark_theme', 'USE_DEVICE_THEME')
  const saved = [...storage]
  let dark = false
  vi.stubGlobal('window', { matchMedia: () => ({ matches: dark }) })
  changeColor()
  expect(document.documentElement.classList.remove).toHaveBeenCalledWith('dark')
  dark = true
  changeColor()
  expect(document.documentElement.classList.add).toHaveBeenCalledWith('dark')
  expect([...storage]).toEqual(saved)
  expect(mock.set).not.toHaveBeenCalled()
})

it('falls back to the system theme for missing or unknown stored values without rewriting them', () => {
  expect(getCurrentMode()).toBe('USE_DEVICE_THEME')
  storage.set('dark_theme', 'unknown')
  expect(getCurrentMode()).toBe('USE_DEVICE_THEME')
  expect(storage.get('dark_theme')).toBe('unknown')
})


it.each(['main', 'window-device'])('synchronizes both layers of the %s direct-distribution Mac window', async (label) => {
  vi.stubGlobal('__IS_TAURI__', true)
  mock.getWindow.mockReturnValue({ label, setBackgroundColor: mock.setBackgroundColor })
  const property = vi.fn(() => '#eeecfc')
  vi.stubGlobal('getComputedStyle', vi.fn(() => ({ getPropertyValue: property })))
  changeColorMode('OFF')
  await vi.waitFor(() => expect(mock.setBackgroundColor).toHaveBeenLastCalledWith('#eeecfc'))
  property.mockReturnValue('#1e1f2a')
  changeColorMode('ON')
  await vi.waitFor(() => expect(mock.setBackgroundColor).toHaveBeenLastCalledWith('#1e1f2a'))
  expect(property).toHaveBeenCalledWith('--md-sys-color-surface-container')
})

it.each(['about', 'media-preview-warm', 'screen-capture-overlay'])('leaves %s windows unchanged', async (label) => {
  vi.stubGlobal('__IS_TAURI__', true)
  mock.getWindow.mockReturnValue({ label, setBackgroundColor: mock.setBackgroundColor })
  changeColor()
  await vi.dynamicImportSettled()
  expect(mock.setBackgroundColor).not.toHaveBeenCalled()
})

it.each(['browser', 'app-store', 'windows', 'linux'])('does not use the Mac background path in %s mode', async (variant) => {
  vi.stubGlobal('__IS_TAURI__', variant !== 'browser')
  if (variant === 'app-store') vi.stubEnv('VITE_MAC_APP_STORE', '1')
  if (variant === 'windows' || variant === 'linux') vi.stubGlobal('navigator', { userAgent: variant })
  changeColor()
  await vi.dynamicImportSettled()
  expect(mock.getWindow).not.toHaveBeenCalled()
})

it('scopes both background permissions to ordinary Mac windows', () => {
  expect(macosBackground.platforms).toEqual(['macOS'])
  expect(macosBackground.windows).toEqual(['main', 'window-*'])
  expect(macosBackground.permissions).toEqual([
    'core:window:allow-set-background-color',
    'core:webview:allow-set-webview-background-color',
  ])
})
