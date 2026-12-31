import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import DesktopUpdateButton from '@/views/about/DesktopUpdateButton.vue'
import AboutView from '@/views/about/AboutView.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), openUrl: vi.fn(), listen: vi.fn(), openAbout: vi.fn() }))
vi.mock('vue', async importOriginal => {
  const vue = await importOriginal<typeof import('vue')>()
  return { ...vue, Transition: vue.BaseTransition }
})
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: ref({}) }) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@/lib/api/tauri-window', () => ({ openAboutWindow: mocks.openAbout }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetchOp: vi.fn() }))
vi.mock('@/lib/api/native-invoke', () => ({
  invoke: mocks.invoke,
  Channel: class { constructor(public onmessage: (value: number | null) => void) {} },
}))
vi.mock('@/lib/browser', () => ({ openUrl: mocks.openUrl }))
vi.mock('@/lib/clipboard', () => ({ copyTextToClipboard: vi.fn() }))

clientTemplate(DesktopUpdateButton, 'src/views/about/DesktopUpdateButton.vue')
clientTemplate(AboutView, 'src/views/about/AboutView.vue')
const Button = { template: '<button><slot /></button>' }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.listen.mockResolvedValue(vi.fn())
  mocks.invoke.mockResolvedValue({ hasUpdate: true, latestVersion: '4.0.1', url: 'https://example.test/release', nextCheckAt: Date.now() + 86400000 })
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('__APP_VERSION__', '4.0.0')
  vi.stubGlobal('navigator', { platform: 'Fixture', language: 'en-US', userAgent: 'Fixture' })
})
afterEach(() => vi.unstubAllGlobals())

async function about(supported: boolean, update = false) {
  vi.stubGlobal('location', { search: update ? '?update' : '' })
  vi.stubGlobal('window', { __PLAIN_DESKTOP_UPDATE__: supported })
  const view = renderView(AboutView, {}, { VFilledButton: Button, VIconButton: Button })
  await flush()
  return { ...view, button: (label: string) => nodes(view.root).find(node => node.tag === 'button' && content(node) === label)! }
}

describe('About desktop updates', () => {
  it('keeps social buttons named and their decorative SVGs silent', async () => {
    const view = await about(true)
    try {
      for (const name of ['Discord', 'GitHub', 'X', 'Reddit', 'YouTube']) {
        const button = nodes(view.root).find(node => node.tag === 'button' && node.props['aria-label'] === name)
        expect(button, name).toBeDefined()
        const icon = nodes(button!).find(node => node.tag === 'svg')
        expect(icon, name).toBeDefined()
        expect(icon!.props['aria-hidden'], name).toBe('true')
      }
    } finally { view.unmount() }
  })
  it('checks when opened without a main window app snapshot', async () => {
    const view = await about(true)
    try {
      expect(content(view.root)).toContain('update_available')
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('check_desktop_update', { refresh: true })
      mocks.invoke.mockResolvedValueOnce({ hasUpdate: false })
      mocks.listen.mock.calls[0][1]({ payload: false })
      await flush()
      expect(content(view.root)).toContain('up_to_date')
      expect(mocks.invoke).toHaveBeenCalledTimes(2)
    } finally { view.unmount() }
  })
  it('shows a failed check and refreshes on the next About open', async () => {
    mocks.invoke.mockRejectedValueOnce('Update source rate limited')
    const view = await about(true)
    try {
      expect(content(view.root)).toContain('Update source rate limited')
      expect(view.button('install_update')).toBeUndefined()
      mocks.listen.mock.calls[0][1]({ payload: false })
      await flush()
      expect(content(view.root)).toContain('update_available')
      expect(content(view.root)).not.toContain('Update source rate limited')
    } finally { view.unmount() }
  })
  it('keeps installation behind the update dialog action', async () => {
    const view = await about(true, true)
    try {
      expect(content(view.root)).not.toContain('debug_info')
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('check_desktop_update', { refresh: false })
      click(view.button('update_now'))
      await flush()
      expect(mocks.invoke).toHaveBeenLastCalledWith('install_desktop_update', { progress: expect.anything() })
    } finally { view.unmount() }
  })
  it('runs the local update once without passing a URL or package path, and permits retry after failure', async () => {
    let fail!: (reason: string) => void
    const view = await about(true)
    mocks.invoke.mockClear().mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject }))
    try {
      click(view.button('install_update'))
      await flush()
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('install_desktop_update', { progress: expect.anything() })
      expect(view.button('installing_update').props.disabled).toBe(true)
      expect(mocks.openUrl).not.toHaveBeenCalled()
      const bar = () => nodes(view.root).find(node => node.props.role === 'progressbar')
      expect(bar()).toBeDefined()
      expect(bar()!.props['aria-valuenow']).toBeUndefined()
      const { progress } = mocks.invoke.mock.calls[0][1]
      progress.onmessage(42)
      await flush()
      expect(bar()!.props['aria-valuenow']).toBe(42)
      progress.onmessage(null)
      await flush()
      expect(bar()!.props['aria-valuenow']).toBeUndefined()
      fail('Update package checksum mismatch')
      await flush()
      expect(bar()).toBeUndefined()
      expect(content(view.root)).toContain('Update package checksum mismatch')
      expect(view.button('install_update').props.disabled).toBe(false)
    } finally { view.unmount() }
  })
  it('does not offer the local command for store or system-managed installs', async () => {
    const view = await about(false)
    try {
      expect(view.button('install_update')).toBeUndefined()
      click(view.button('view_release'))
      expect(mocks.openUrl).toHaveBeenCalledExactlyOnceWith('https://example.test/release')
      expect(mocks.invoke.mock.calls.map(([command]) => command)).not.toContain('install_desktop_update')
    } finally { view.unmount() }
  })
})

it('restores the daily schedule, responds to About and stops on unmount', async () => {
  vi.useFakeTimers()
  const stop = vi.fn()
  mocks.listen.mockResolvedValue(stop)
  mocks.invoke.mockResolvedValueOnce({ hasUpdate: false, nextCheckAt: Date.now() + 3600000 })
  const view = renderView(DesktopUpdateButton, {}, { VFilledButton: Button })
  try {
    await flush()
    expect(content(view.root)).toBe('')
    mocks.listen.mock.calls[0][1]({ payload: true })
    await flush()
    click(nodes(view.root).find(node => node.tag === 'button')!)
    expect(mocks.openAbout).toHaveBeenCalledExactlyOnceWith(true)
    await vi.advanceTimersByTimeAsync(3599999)
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('check_desktop_update')
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
    vi.useRealTimers()
  }
  expect(stop).toHaveBeenCalledOnce()
})

it('does not schedule another check after a late response to a closed window', async () => {
  vi.useFakeTimers()
  let resolve!: (value: unknown) => void
  mocks.invoke.mockReturnValueOnce(new Promise(done => { resolve = done }))
  try {
    const view = renderView(DesktopUpdateButton, {}, { VFilledButton: Button })
    await flush()
    view.unmount()
    resolve({ hasUpdate: true, nextCheckAt: Date.now() + 86400000 })
    await vi.advanceTimersByTimeAsync(86400000)
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('check_desktop_update')
  } finally {
    vi.useRealTimers()
  }
})
