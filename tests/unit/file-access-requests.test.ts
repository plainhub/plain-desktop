import { expect, it, vi } from 'vitest'
import { showFileAccessSettings } from '@/lib/device/file-access-requests'
import AccessSettingsDialog from '@/views/home/remote-access/AccessSettingsDialog.vue'

const state = vi.hoisted(() => ({ local: true, queue: [] as { component: unknown; props?: object }[], push: vi.fn(), write: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => state.local }))
vi.mock('@/components/modal', () => ({ modalQueue: { value: state.queue }, pushModal: state.push }))
vi.mock('@/lib/api/local-server', () => ({ writeLocalAccessSetting: state.write }))

it('opens one local settings dialog without modifying permissions or closing existing work', async () => {
  state.local = false
  await showFileAccessSettings()
  expect(state.push).not.toHaveBeenCalled()
  state.local = true
  state.queue.push({ component: {} })
  await Promise.all([showFileAccessSettings(), showFileAccessSettings()])
  expect(state.push).toHaveBeenCalledExactlyOnceWith(AccessSettingsDialog, { fileRequest: 1 })
  const props = { value: { fileRequest: 0 } }
  state.queue.push({ component: AccessSettingsDialog, props })
  await showFileAccessSettings()
  expect(props.value.fileRequest).toBe(1)
  await showFileAccessSettings()
  expect(props.value.fileRequest).toBe(2)
  expect(state.push).toHaveBeenCalledOnce()
  expect(state.write).not.toHaveBeenCalled()
})
