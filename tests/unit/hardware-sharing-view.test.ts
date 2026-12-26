import { loginPeers, type LoginPeer } from '@/lib/device/login-peers'
import { nativeGqlFetch } from '@/lib/api/gql-client'
import { DeviceType, PeerStatus } from '@/lib/status'
import RequestAccessButton from '@/components/RequestAccessButton.vue'
import DeviceSelect from '@/components/DeviceSelect.vue'
import { h, KeepAlive, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const fixture = vi.hoisted(() => ({
  empty: false,
  request: vi.fn(),
  access: vi.fn(async (_id: string): Promise<string[]> => ['HARDWARE_SPEAKER', 'HARDWARE_MICROPHONE', 'HARDWARE_CAMERA']),
  pushed: undefined as (() => void) | undefined,
  attached: undefined as (() => void) | undefined,
  saved: vi.fn(() => ({})),
  save: vi.fn(async (_key: string, _value: unknown) => {}),
  sessions: vi.fn(async (_peer: string) => []),
  inputs: vi.fn(async () => ({ routing: 'settings', speaker: 'ready', microphone: 'ready', camera: 'ready' })),
  activate: vi.fn(),
  events: undefined as ((session: any) => void) | undefined,
  controls: vi.fn(),
  flip: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  startAudio: vi.fn(),
  stopAudio: vi.fn(),
  readOutput: vi.fn(),
  soundSettings: vi.fn(),
  cameraSettings: vi.fn(),
  installer: vi.fn(),
  openCable: vi.fn(),
  revealCable: vi.fn(),
}))
vi.mock('@/lib/api/mutation', () => ({ requestAccessGQL: 'requestAccess', initMutation: () => ({ loading: false }) }))
vi.mock('@/lib/api/peer-client', () => ({ gqlFetchPeer: fixture.request }))
vi.mock('@/lib/api/gql-client', () => ({ nativeGqlFetch: vi.fn() }))
vi.mock('@/lib/device/login-peers', async () => {
  const loginPeers = (await import('vue')).ref<import('@/lib/device/login-peers').LoginPeer[]>([])
  return { loginPeers, findLoginPeer: (id: string) => loginPeers.value.find(peer => peer.id === id) ?? { id } }
})
vi.mock('@/plugins/tapphone', () => ({ default: vi.fn() }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/lib/prefs/core', () => ({ hardwareDevicesKey: 'hardware_sharing_devices', get: fixture.saved, set: fixture.save }))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
  Translation: { props: ['keypath'], setup: (props: { keypath: string }, { slots }: import('vue').SetupContext) =>
    () => h('p', [props.keypath, slots.name?.(), slots.link?.(), slots.settings?.()]) },
}))
vi.mock('@/lib/api/subscription-connection', () => ({ openNative: vi.fn() }))
vi.mock('@/lib/api/subscription-client', () => ({
  SubscriptionClient: class {
    private ready?: () => void
    setOperations() {}
    onConnectionChange() { return () => {} }
    subscribe(field: string, next: (session: any) => void, _end: () => void, ready: () => void) {
      if (field === 'accessUpdated') {
        fixture.pushed = () => next(true)
        fixture.attached = ready
        return () => { fixture.pushed = undefined }
      }
      fixture.events = next
      this.ready = ready
      return () => {}
    }
    start() { fixture.attached?.(); this.ready?.() }
    stop() {}
  },
}))
vi.mock('@/components/base/VModal.vue', async () => ({ default: (await import('../helpers/vue-node-renderer')).ModalShell }))
vi.mock('@/components/base/VDropdown.vue', () => ({
  default: { setup: (_: any, { slots }: any) => () => h('nav', slots.default()) },
}))
vi.mock('@/components/base/VSelect.vue', () => ({
  default: {
    props: ['options'],
    emits: ['update:modelValue'],
    setup: (props: { options: Array<{ label: string; value: string }> }, { emit }: any) =>
      () => h('div', props.options.map(option => h('button', { onClick: () => emit('update:modelValue', option.value) }, option.label))),
  },
}))
vi.mock('@/components/base/VFilledButton.vue', () => ({
  default: { setup: (_: any, { slots }: any) => () => h('button', slots.default()) },
}))
vi.mock('@/components/base/VIconButton.vue', () => ({
  default: {
    props: { ariaLabel: { type: String, required: true } },
    setup: (props: { ariaLabel: string }, { slots }: any) => () => h('button', { 'aria-label': props.ariaLabel }, slots.default()),
  },
}))
vi.mock('@/components/base/VTextButton.vue', () => ({
  default: { setup: (_: any, { slots }: any) => () => h('button', slots.default()) },
}))
vi.mock('@/components/base/VOutlinedButton.vue', () => ({
  default: { setup: (_: any, { slots }: any) => () => h('button', slots.default()) },
}))
vi.mock('@/views/home/hardware-sharing', () => ({
  hardwareCandidates: () => [
    { id: 'shared', name: 'Shared', app: { capabilities: ['HARDWARE_SPEAKER', 'HARDWARE_MICROPHONE'], access: ['HARDWARE_SPEAKER', 'HARDWARE_MICROPHONE'] } },
    { id: 'input', name: 'Camera phone', app: { capabilities: ['HARDWARE_CAMERA'], access: ['HARDWARE_CAMERA'] } },
    { id: 'mic', name: 'Mic phone', app: { capabilities: ['HARDWARE_MICROPHONE'], access: ['HARDWARE_MICROPHONE'] } },
    { id: 'phone', name: 'Test phone', app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] } },
    { id: 'tablet', name: 'Test tablet', app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] } },
  ],
  loadHardwareTarget: async (peer: unknown) => fixture.empty ? undefined : peer,
  retainOfflineTargets: (found: unknown[]) => found,
  readHardwareSessions: fixture.sessions,
  readHardwareAccess: fixture.access,
  readCameraControls: fixture.controls,
  setCameraFacing: fixture.flip,
  startHardware: fixture.start,
  stopHardware: fixture.stop,
  startStream: fixture.startAudio,
  stopStream: fixture.stopAudio,
  readSpeakerOutput: fixture.readOutput,
  soundSettingsUrl: 'x-apple.systempreferences:com.apple.Sound-Settings.extension',
  openSoundSettings: fixture.soundSettings,
  openCameraSettings: fixture.cameraSettings,
  readInputStatus: fixture.inputs,
  activateCamera: fixture.activate,
  openDriverPackage: fixture.installer,
  openCableSetup: fixture.openCable,
  revealCablePackage: fixture.revealCable,
}))

import * as hardware from '@/views/home/hardware-sharing'
import View from '@/views/home/HardwareSharingCard.vue'
import HardwareGuide from '@/views/home/HardwareGuide.vue'

clientTemplate(HardwareGuide, 'src/views/home/HardwareGuide.vue')

clientTemplate(RequestAccessButton, 'src/components/RequestAccessButton.vue')
clientTemplate(DeviceSelect, 'src/components/DeviceSelect.vue')

const helpIcon = (root: Parameters<typeof nodes>[0]) =>
  nodes(root).find(n => n.tag === 'button' && n.props['aria-label'] === 'hardware_help')!

const soundIcons = (root: Parameters<typeof nodes>[0]) =>
  nodes(root).filter(n => n.tag === 'button' && n.props['aria-label'] === 'hardware_open_sound_settings')

it.each([
  { cached: true, ready: false },
  { cached: false, ready: false },
  { cached: true, ready: true },
  { cached: false, ready: true },
])('keeps speaker sharing across Home navigation (KeepAlive: $cached, READY: $ready)', async ({ cached, ready }) => {
  vi.stubGlobal('window', new EventTarget())
  fixture.saved.mockReturnValueOnce({ speaker: 'phone' })
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.sessions.mockClear()
  fixture.stop.mockClear()
  fixture.stopAudio.mockClear().mockResolvedValueOnce(undefined)
  fixture.startAudio.mockClear().mockResolvedValueOnce(undefined)
  const session = { id: 'sound', type: 'SPEAKER', status: 'READY' }
  let resolve!: (result: typeof session) => void
  fixture.start.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const home = ref(true)
  const Card = clientTemplate(View, 'src/views/home/HardwareSharingCard.vue')
  const render = () => home.value ? h(Card) : null
  const page = renderView({ setup: () => cached ? () => h(KeepAlive, render) : render })
  try {
    await flush()
    click(nodes(page.root).find(node => node.tag === 'button' && content(node).trim() === 'connect')!)
    if (ready) {
      resolve(session)
      await flush()
    }
    home.value = false
    await flush()
    if (!ready) resolve(session)
    await flush()
    expect(fixture.startAudio).toHaveBeenCalledWith('phone', 'sound', 'SPEAKER')
    fixture.events!({ ...session, status: 'ACTIVE' })
    home.value = true
    await flush()
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).toContain('hardware_disconnect')
    expect(fixture.sessions).toHaveBeenCalledOnce()
    expect(fixture.startAudio).toHaveBeenCalledOnce()
    expect(fixture.stop).not.toHaveBeenCalled()
    expect(fixture.stopAudio).not.toHaveBeenCalled()
    home.value = false
    await flush()
    fixture.events!({ ...session, status: 'CLOSED' })
    await flush()
    expect(fixture.stopAudio).toHaveBeenCalledExactlyOnceWith('SPEAKER')
    home.value = true
    await flush()
    expect(content(page.root)).not.toContain('hardware_disconnect')
  } finally {
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('remembers each selection across mounts without starting any hardware', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.start.mockClear()
  fixture.save.mockClear()
  const mount = () => renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  let page = mount()
  const buttons = (text: string) => nodes(page.root).filter(n => n.tag === 'button' && content(n).trim() === text)
  try {
    await flush()
    click(buttons('Test tablet')[0])
    click(buttons('Mic phone')[0])
    click(buttons('Camera phone')[0])
    await flush()
    const key = 'hardware_sharing_devices'
    const saved = { speaker: 'tablet', microphone: 'mic', camera: 'input' }
    expect(fixture.save).toHaveBeenCalledTimes(3)
    expect(fixture.save).toHaveBeenLastCalledWith(key, saved)
    page.unmount()
    fixture.empty = true
    fixture.sessions.mockClear()
    fixture.saved.mockReturnValueOnce(saved)
    page = mount()
    await flush()
    expect(fixture.sessions).not.toHaveBeenCalled()
    fixture.empty = false
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(fixture.sessions.mock.calls.map(([id]) => id).sort()).toEqual(['input', 'mic', 'tablet'])
    expect(buttons('connect').map(n => n.props.disabled)).toEqual([false, false, false])
    expect(fixture.save).toHaveBeenCalledTimes(3)
    expect(fixture.start).not.toHaveBeenCalled()
  } finally {
    fixture.empty = false
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('shares one subscription for a remembered device and preserves an unavailable selection', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.saved.mockReturnValueOnce({ speaker: 'shared', microphone: 'shared', camera: 'phone' })
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.sessions.mockClear()
  fixture.save.mockClear()
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (text: string) => nodes(page.root).filter(n => n.tag === 'button' && content(n).trim() === text)
  try {
    await flush()
    expect(fixture.sessions).toHaveBeenCalledExactlyOnceWith('shared')
    expect(buttons('connect').map(n => n.props.disabled)).toEqual([false, false, true])
    click(buttons('Mic phone')[0])
    await flush()
    expect(fixture.save).toHaveBeenCalledExactlyOnceWith('hardware_sharing_devices', { speaker: 'shared', microphone: 'mic', camera: 'phone' })
  } finally {
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('opens sound settings beside the active speaker and removes the action on disconnect', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', new EventTarget())
  const ready = { id: 'session', peerId: 'host', type: 'SPEAKER', status: 'READY', closeReason: null }
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.start.mockResolvedValue(ready)
  fixture.stop.mockResolvedValue(true)
  const page = renderView(clientTemplate(View, "src/views/home/HardwareSharingCard.vue"))
  const button = (label: string) => nodes(page.root).find(entry => entry.tag === 'button' && content(entry).trim() === label)!
  try {
    await flush()
    const title = nodes(page.root).find(entry => entry.tag === 'h2')!
    expect(title.props.class).toBe('card-title')
    expect(content(title)).toBe('hardware_sharing')
    expect(nodes(title).some(entry => entry.tag === 'svg' || entry.tag.startsWith('i-'))).toBe(false)
    click(button('Test tablet'))
    await flush()
    click(button('connect'))
    await flush()
    expect(fixture.start).toHaveBeenCalledWith('tablet', 'SPEAKER')
    expect(fixture.startAudio).toHaveBeenCalledWith('tablet', 'session', 'SPEAKER')
    expect(content(page.root)).not.toContain('hardware_speaker_waiting_audio')
    expect(content(page.root)).not.toContain('hardware_system_playing')
    fixture.events?.({ ...ready, status: 'ACTIVE' })
    await flush()
    expect(button('hardware_select_system_output')).toBeUndefined()
    expect(soundIcons(page.root)).toHaveLength(1)
    expect(content(page.root)).not.toContain('hardware_system_playing')
    const status = () => nodes(page.root).find(node => node.props.class?.split(' ').includes('session'))!.props.class
    expect(status()).toContain('pending')
    expect(status()).not.toContain('active')
    click(soundIcons(page.root)[0])
    await flush()
    expect(fixture.soundSettings).toHaveBeenCalled()
    fixture.readOutput.mockResolvedValue({ output: 'selected' })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).not.toContain('hardware_system_playing')
    expect(status()).toContain('active')
    click(soundIcons(page.root)[0])
    await flush()
    expect(fixture.soundSettings).toHaveBeenCalledTimes(2)
    click(button('hardware_disconnect'))
    await flush()
    expect(fixture.stopAudio).toHaveBeenCalled()
    expect(fixture.stop).toHaveBeenCalledWith('tablet', 'session')
    expect(content(page.root)).not.toContain('hardware_system_playing')
    expect(button('hardware_restore_system_output')).toBeUndefined()
    expect(soundIcons(page.root)).toHaveLength(0)
  } finally {
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it.each(['DISCONNECTED', 'STOPPED', 'REVOKED'])('restores the speaker action after %s without a disconnect notice', async closeReason => {
  fixture.stopAudio.mockClear().mockResolvedValueOnce(undefined)
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'selected' })
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const button = (label: string) => nodes(page.root).find(n => n.tag === 'button' && content(n).trim() === label)!
  try {
    await flush()
    click(button('Test tablet'))
    await flush()
    const session = { id: 'speaker', type: 'SPEAKER' }
    fixture.events?.({ ...session, status: 'ACTIVE' })
    await flush()
    expect(button('hardware_disconnect')).toBeDefined()
    fixture.events?.({ ...session, status: 'CLOSED', closeReason })
    await flush()
    expect(fixture.stopAudio).toHaveBeenCalledWith('SPEAKER')
    expect(button('hardware_reconnect')).toBeDefined()
    expect(content(page.root)).not.toContain('hardware_device_disconnected')
    expect(content(page.root).includes('hardware_enable')).toBe(closeReason === 'REVOKED')
  } finally {
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('offers the installer instead of connecting when Core Audio has not registered the output', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.start.mockClear()
  fixture.installer.mockClear().mockResolvedValue(undefined)
  fixture.inputs.mockResolvedValueOnce({ routing: 'settings', speaker: 'missing', microphone: 'ready', camera: 'ready' })
  fixture.readOutput.mockResolvedValue({ output: 'missing' })
  const card = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  try {
    await flush()
    click(nodes(card.root).find(item => item.tag === 'button' && content(item) === 'hardware_install_component')!)
    await flush()
    expect(fixture.installer).toHaveBeenCalledOnce()
    expect(fixture.start).not.toHaveBeenCalled()
    expect(nodes(card.root).filter(item => item.tag === 'button' && content(item) === 'connect')).toHaveLength(2)
  } finally {
    card.unmount()
    vi.unstubAllGlobals()
  }
})

it.each(['settings', 'sink', 'loopback'])('connects phone inputs independently and flips the camera with %s routing', async routing => {
  const audio = routing === 'settings' ? 'ready' : 'installed'
  fixture.inputs.mockResolvedValue({ routing, speaker: audio, microphone: audio, camera: 'ready' })
  fixture.flip.mockClear()
  fixture.startAudio.mockClear()
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.start.mockImplementation(async (id, type) => ({ id, type, status: 'READY' }))
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (text: string) => nodes(page.root).filter(item => item.tag === 'button' && content(item).trim() === text)
  try {
    await flush()
    expect(content(page.root)).toContain('hardware_sharing')
    expect(buttons('Mic phone')).toHaveLength(1)
    click(buttons('Mic phone')[0])
    await flush()
    click(buttons('connect')[1])
    await flush()
    expect(fixture.startAudio).toHaveBeenCalledWith('mic', 'mic', 'MICROPHONE')
    fixture.events?.({ id: 'mic', type: 'MICROPHONE', status: 'ACTIVE' })
    await flush()
    expect(soundIcons(page.root)).toHaveLength(routing === 'settings' ? 1 : 0)
    click(buttons('Camera phone')[0])
    await flush()
    click(buttons('connect')[1])
    await flush()
    expect(fixture.startAudio).toHaveBeenCalledWith('input', 'input', 'CAMERA')
    expect(content(page.root)).not.toContain('hardware_select_camera')
    if (routing !== 'loopback') {
      click(routing === 'settings' ? buttons('hardware_help')[0] : helpIcon(page.root))
      await flush()
      expect(content(page.root)).toContain(routing === 'settings' ? 'hardware_select_camera' : 'hardware_linux_camera')
      expect(content(page.root).includes('hardware_uninstall_help')).toBe(routing === 'settings')
      const links = nodes(page.root).filter(n => n.tag === 'a' && content(n) === 'hardware_sound_settings')
      expect(links).toHaveLength(routing === 'settings' ? 2 : 0)
      fixture.soundSettings.mockClear()
      for (const link of links) {
        expect(link.props.href).toBe('x-apple.systempreferences:com.apple.Sound-Settings.extension')
        click(link)
        await flush()
      }
      expect(fixture.soundSettings).toHaveBeenCalledTimes(links.length)
      click(buttons('close')[0])
      await flush()
      expect(content(page.root)).not.toContain('hardware_select_camera')
    } else {
      click(helpIcon(page.root))
      await flush()
      expect(content(page.root)).toContain('hardware_windows_microphone')
      expect(content(page.root)).toContain('hardware_cable_setup')
      expect(content(page.root)).not.toContain('hardware_select_system_input')
      expect(content(page.root)).not.toContain('hardware_uninstall_help')
      expect(buttons('hardware_cable_show')).toHaveLength(0)
      fixture.openCable.mockRejectedValueOnce(new Error('Unavailable'))
      expect(content(page.root)).not.toContain('VB-CABLE')
      expect(content(page.root)).not.toContain('Windows')
      click(buttons('hardware_install_component')[0])
      await flush()
      expect(fixture.openCable).toHaveBeenCalledOnce()
      click(buttons('hardware_cable_show')[0])
      await flush()
      expect(fixture.revealCable).toHaveBeenCalledOnce()
      click(buttons('close')[0])
      await flush()
      expect(buttons('hardware_unavailable')).toHaveLength(0)
    }
    const flip = () => nodes(page.root).filter(n => n.tag === 'button' && n.props['aria-label'] === 'hardware_flip_camera')
    const active = { id: 'input', type: 'CAMERA', status: 'ACTIVE' }
    fixture.controls.mockClear()
    fixture.controls.mockResolvedValueOnce({ facing: 'BACK', availableFacings: ['BACK'] })
    fixture.events?.({ ...active, id: 'single' })
    await flush()
    expect(flip()).toHaveLength(0)
    const dual = { facing: 'BACK', availableFacings: ['FRONT', 'BACK'] }
    fixture.controls.mockResolvedValueOnce(dual)
    fixture.events?.(active)
    await flush()
    expect(fixture.controls).toHaveBeenLastCalledWith('input', 'input')
    expect(flip()).toHaveLength(1)
    expect(flip()[0].parent?.props.class).toContain('session')
    expect(content(flip()[0])).toBe('')
    let finishFlip!: () => void
    fixture.flip.mockReturnValueOnce(new Promise(resolve => {
      finishFlip = () => resolve({ ...dual, facing: 'FRONT' })
    })).mockResolvedValueOnce(dual)
    click(flip()[0])
    click(flip()[0])
    expect(fixture.flip).toHaveBeenCalledTimes(1)
    finishFlip()
    await flush()
    expect(fixture.flip).toHaveBeenCalledWith('input', 'input', 'FRONT')
    expect(fixture.controls).toHaveBeenCalledTimes(2)
    click(flip()[0])
    await flush()
    expect(fixture.flip).toHaveBeenLastCalledWith('input', 'input', 'BACK')
    expect(fixture.startAudio).toHaveBeenCalledTimes(2)
    fixture.events?.({ id: 'mic', type: 'MICROPHONE', status: 'CLOSED' })
    await flush()
    expect(buttons('hardware_disconnect')).toHaveLength(2)
    click(buttons('hardware_disconnect')[1])
    await flush()
    expect(fixture.stopAudio).toHaveBeenCalledWith('CAMERA')
    expect(content(page.root)).not.toContain('hardware_select_camera')
    expect(flip()).toHaveLength(0)
    expect(buttons('hardware_disconnect')).toHaveLength(1)
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('restores the second input on a selected peer without opening a second subscription', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (text: string) => nodes(page.root).filter(item => item.tag === 'button' && content(item) === text)
  try {
    await flush()
    click(buttons('Shared')[0])
    await flush()
    const listener = fixture.events
    listener?.({ id: 'mic', type: 'MICROPHONE', status: 'ACTIVE' })
    click(buttons('Shared')[1])
    await flush()
    expect(fixture.events).toBe(listener)
    expect(buttons('hardware_disconnect')).toHaveLength(1)
  } finally {
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('keeps hardware labels but hides unusable controls without devices', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.empty = true
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  try {
    await flush()
    for (const key of ['speaker', 'microphone', 'camera', 'no_devices']) {
      expect(content(page.root)).toContain('hardware_' + key)
    }
    expect(nodes(page.root).filter(item => item.props.class === 'controls').flatMap(item => nodes(item).filter(n => n.tag === 'button'))).toHaveLength(0)
    const outdated = { routing: 'settings', speaker: 'ready', speakerUpdateAvailable: true, microphone: 'ready', camera: 'ready' }
    fixture.inputs.mockResolvedValueOnce(outdated)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).toContain('hardware_update_driver')
    fixture.inputs.mockResolvedValueOnce({ routing: 'settings', speaker: 'missing', microphone: 'ready', camera: 'ready' })
    fixture.readOutput.mockResolvedValue({ output: 'missing' })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).toContain('hardware_install_component')
  } finally {
    fixture.empty = false
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('requires explicit microphone setup and camera activation before starting a phone session', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.start.mockClear()
  fixture.installer.mockClear()
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.inputs.mockResolvedValue({ routing: 'settings', speaker: 'inUse', microphone: 'missing', camera: 'enable' })
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const button = (label: string) => nodes(page.root).find(n => n.tag === 'button' && content(n) === label)!
  try {
    await flush()
    expect(fixture.installer).not.toHaveBeenCalled()
    expect(fixture.activate).not.toHaveBeenCalled()
    expect(button('hardware_install_component')).toBeDefined()
    click(button('hardware_install_component'))
    await flush()
    expect(fixture.installer).toHaveBeenCalledWith('MICROPHONE', false)
    click(button('hardware_enable_camera'))
    await flush()
    expect(fixture.activate).toHaveBeenCalledOnce()
    expect(fixture.start).not.toHaveBeenCalled()
    expect(button('hardware_uninstall_speaker').props.disabled).toBe(true)
    fixture.inputs.mockResolvedValue({ routing: 'settings', speaker: 'ready', microphone: 'ready', camera: 'unavailable' })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(button('hardware_install_component')).toBeUndefined()
    expect(button('hardware_unavailable').props.title).toBe('hardware_camera_unavailable')
    expect(button('hardware_enable_camera')).toBeUndefined()
    click(button('hardware_uninstall_microphone'))
    await flush()
    expect(fixture.installer).toHaveBeenLastCalledWith('MICROPHONE', true)
    expect(fixture.start).not.toHaveBeenCalled()
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('offers the speaker driver update only on request and refreshes after installation', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.installer.mockClear()
  fixture.start.mockClear()
  fixture.readOutput.mockResolvedValue({ output: 'selected' })
  const status = { routing: 'settings', speaker: 'inUse', microphone: 'ready', camera: 'ready', speakerUpdateAvailable: true }
  fixture.inputs.mockResolvedValue(status)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const button = (label: string) => nodes(page.root).find(n => n.tag === 'button' && content(n) === label)!
  try {
    await flush()
    expect(button('hardware_update_driver')).toBeDefined()
    expect(button('hardware_reconnect')).toBeUndefined()
    expect(button('hardware_uninstall_speaker').props.disabled).toBe(true)
    expect(fixture.installer).not.toHaveBeenCalled()
    click(button('hardware_update_driver'))
    await flush()
    expect(fixture.installer).toHaveBeenCalledExactlyOnceWith('SPEAKER', false)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(button('hardware_update_driver')).toBeDefined()
    fixture.inputs.mockResolvedValue({ ...status, speakerUpdateAvailable: false })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(button('hardware_update_driver')).toBeUndefined()
    expect(button('hardware_reconnect')).toBeDefined()
    expect(fixture.start).not.toHaveBeenCalled()
    expect(fixture.installer).toHaveBeenCalledTimes(1)
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('offers the microphone update independently and refreshes after the installer closes', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.installer.mockClear()
  const status = { routing: 'settings', microphone: 'ready', microphoneUpdateAvailable: true, speaker: 'ready', camera: 'ready' }
  fixture.inputs.mockResolvedValue(status)
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const updates = () => nodes(page.root).filter(n => n.tag === 'button' && content(n) === 'hardware_update_driver')
  try {
    await flush()
    expect(updates()).toHaveLength(1)
    expect(fixture.installer).not.toHaveBeenCalled()
    click(updates()[0])
    await flush()
    expect(fixture.installer).toHaveBeenCalledExactlyOnceWith('MICROPHONE', false)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(updates()).toHaveLength(1)
    fixture.inputs.mockResolvedValue({ ...status, microphoneUpdateAvailable: false })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(updates()).toHaveLength(0)
    expect(fixture.installer).toHaveBeenCalledTimes(1)
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('checks a pending audio change once and clears the message when the device registers', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const pending = { routing: 'settings', speaker: 'ready', microphone: 'updating', camera: 'ready' }
  fixture.inputs.mockClear().mockResolvedValueOnce(pending)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  try {
    await flush()
    expect(content(page.root)).toContain('hardware_audio_updating')
    await vi.runOnlyPendingTimersAsync()
    await flush()
    expect(fixture.inputs).toHaveBeenCalledTimes(2)
    expect(content(page.root)).not.toContain('hardware_audio_updating')
    expect(content(page.root)).not.toContain('hardware_audio_failed')
    fixture.inputs.mockResolvedValue(pending)
    window.dispatchEvent(new Event('focus'))
    await flush()
    await vi.runOnlyPendingTimersAsync()
    await flush()
    expect(content(page.root)).toContain('hardware_audio_failed')
    await vi.advanceTimersByTimeAsync(60000)
    expect(fixture.inputs).toHaveBeenCalledTimes(4)
    fixture.inputs.mockRestore()
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).not.toContain('hardware_audio_failed')
    fixture.inputs.mockResolvedValueOnce(pending)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
  } finally {
    page.unmount()
    fixture.inputs.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('keeps sound settings beside the connected microphone after a focus refresh', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.soundSettings.mockClear()
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.start.mockResolvedValue({ id: 'voice', type: 'MICROPHONE', status: 'READY' })
  const mic = { ...phone('mic'), name: 'Mic phone', app: { capabilities: ['HARDWARE_MICROPHONE'], access: ['HARDWARE_MICROPHONE'] } }
  const candidates = vi.spyOn(hardware, 'hardwareCandidates').mockReturnValue([mic])
  const load = vi.spyOn(hardware, 'loadHardwareTarget')
  const status = { routing: 'settings', speaker: 'ready', microphone: 'inUse', camera: 'ready' }
  fixture.inputs.mockResolvedValue(status)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (label: string) => nodes(page.root).filter(n => n.tag === 'button' && content(n).trim() === label)
  const icons = () => soundIcons(page.root)
  try {
    await flush()
    click(buttons('Mic phone')[0])
    await flush()
    expect(icons()).toHaveLength(0)
    click(buttons('connect')[1])
    await flush()
    expect(icons()).toHaveLength(0)
    fixture.events?.({ id: 'voice', type: 'MICROPHONE', status: 'ACTIVE' })
    await flush()
    expect(buttons('hardware_select_system_input')).toHaveLength(0)
    expect(icons()).toHaveLength(1)
    click(icons()[0])
    await flush()
    expect(fixture.soundSettings).toHaveBeenCalledOnce()
    expect(buttons('hardware_disconnect')).toHaveLength(1)
    load.mockRejectedValueOnce(new Error('unreachable'))
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(buttons('hardware_disconnect')).toHaveLength(1)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(icons()).toHaveLength(1)
    click(buttons('hardware_disconnect')[0])
    await flush()
    expect(icons()).toHaveLength(0)
  } finally {
    load.mockRestore()
    candidates.mockRestore()
    page.unmount()
    fixture.inputs.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('updates all three selectors after a late online event and ignores scans from a previous activation', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const active = ref(true)
  const peers = ref<any[]>([])
  const phone = { id: 'phone', name: 'Phone', app: { capabilities: ['HARDWARE_CAMERA', 'HARDWARE_MICROPHONE', 'HARDWARE_SPEAKER'], access: [] } }
  const candidates = vi.spyOn(hardware, 'hardwareCandidates').mockImplementation(() => peers.value)
  const load = vi.spyOn(hardware, 'loadHardwareTarget').mockImplementation(async peer => peer as any)
  const Card = clientTemplate(View, 'src/views/home/HardwareSharingCard.vue')
  const page = renderView({ setup: () => () => h(KeepAlive, () => active.value ? h(Card) : null) })
  try {
    await flush()
    expect(content(page.root)).not.toContain('Phone')
    peers.value = [phone]
    await flush()
    expect(content(page.root).match(/Phone/g)).toHaveLength(3)
    let resolve!: (result: undefined) => void
    load.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    peers.value = [{ ...phone, port: 9443 }]
    await flush()
    active.value = false
    await flush()
    peers.value = [phone]
    await flush()
    expect(load).toHaveBeenCalledTimes(2)
    active.value = true
    await flush()
    resolve(undefined)
    await flush()
    expect(content(page.root).match(/Phone/g)).toHaveLength(3)
    expect(load).toHaveBeenCalledTimes(3)
  } finally {
    page.unmount()
    load.mockRestore()
    candidates.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('guides camera setup from the system response and updates after approval without reconnecting', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.start.mockClear()
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const status = { routing: 'settings', speaker: 'ready', microphone: 'ready', camera: 'enable' }
  fixture.inputs.mockResolvedValue(status)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const button = (label: string) => nodes(page.root).find(n => n.tag === 'button' && content(n).trim() === label)!
  try {
    await flush()
    expect(content(page.root)).toContain('hardware_camera_setup')
    click(button('hardware_enable_camera'))
    await flush()
    expect(content(page.root)).not.toContain('hardware_camera_approval')
    const notify = fixture.activate.mock.lastCall![0]
    notify('signature')
    await flush()
    expect(content(page.root)).toContain('hardware_camera_signature')
    click(button('hardware_enable_camera'))
    await flush()
    const activated = fixture.activate.mock.lastCall![0]
    activated('approval')
    await flush()
    expect(content(page.root)).toContain('hardware_camera_approval')
    expect(button('hardware_enable_camera')).toBeUndefined()
    expect(fixture.cameraSettings).not.toHaveBeenCalled()
    click(button('device_discovery.open_system_settings'))
    await flush()
    expect(fixture.cameraSettings).toHaveBeenCalledOnce()
    fixture.inputs.mockResolvedValue({ ...status, camera: 'ready' })
    activated('ready')
    await flush()
    expect(content(page.root)).not.toContain('hardware_camera_approval')
    click(button('Camera phone'))
    await flush()
    expect(content(page.root)).not.toContain('hardware_camera_connect')
    expect(fixture.start).not.toHaveBeenCalled()
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('keeps phone playback available without offering absent Windows inputs or Mac settings', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.inputs.mockResolvedValue({ routing: 'loopback', speaker: 'installed', microphone: 'unavailable', camera: 'unavailable' })
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  try {
    await flush()
    const buttons = nodes(page.root).filter(item => item.tag === 'button')
    expect(buttons.filter(item => content(item).trim() === 'hardware_unavailable')).toHaveLength(2)
    expect(content(page.root)).not.toContain('hardware_open_sound_settings')
    expect(content(page.root)).not.toContain('hardware_camera_unavailable')
    expect(content(page.root)).not.toContain('hardware_install_component')
    expect(buttons.filter(item => content(item).trim() === 'connect')).toHaveLength(1)
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('shows a PipeWire routing hint only until the phone sink starts streaming', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.inputs.mockResolvedValue({ routing: 'sink', speaker: 'installed', microphone: 'installed', camera: 'ready' })
  const session = { id: 'output', peerId: 'host', type: 'SPEAKER', status: 'READY', closeReason: null }
  fixture.start.mockResolvedValue(session)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const button = (text: string) => nodes(page.root).find(node => node.tag === 'button' && content(node).trim() === text)
  try {
    await flush()
    click(button('Test tablet')!)
    await flush()
    click(button('connect')!)
    await flush()
    fixture.events?.({ ...session, status: 'ACTIVE' })
    await flush()
    expect(content(page.root)).toContain('hardware_linux_speaker')
    expect(button('hardware_linux_speaker')).toBeUndefined()
    expect(button('hardware_open_sound_settings')).toBeUndefined()
    expect(button('hardware_uninstall_microphone')).toBeUndefined()
    fixture.readOutput.mockResolvedValue({ output: 'selected' })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).not.toContain('hardware_linux_speaker')
    expect(nodes(page.root).some(node => node.props.class?.includes('session active'))).toBe(true)
  } finally {
    page.unmount()
    fixture.inputs.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('offers settings for an enabled but missing camera and rechecks on focus without starting a session', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const status = { routing: 'settings', speaker: 'ready', microphone: 'ready', camera: 'notDetected' }
  fixture.inputs.mockResolvedValue(status)
  fixture.start.mockClear()
  fixture.cameraSettings.mockClear()
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (label: string) => nodes(page.root).filter(n => n.tag === 'button' && content(n).trim() === label)
  try {
    await flush()
    expect(content(page.root)).toContain('hardware_camera_not_detected')
    expect(buttons('connect')).toHaveLength(2)
    expect(buttons('hardware_enable_camera')).toHaveLength(0)
    click(buttons('device_discovery.open_system_settings')[0])
    await flush()
    expect(fixture.cameraSettings).toHaveBeenCalledOnce()
    fixture.inputs.mockResolvedValue({ ...status, camera: 'ready' })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).not.toContain('hardware_camera_not_detected')
    expect(buttons('connect')).toHaveLength(3)
    expect(fixture.start).not.toHaveBeenCalled()
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('detects the camera after returning from settings even when registration finishes after focus', async () => {
  vi.stubGlobal('window', new EventTarget())
  vi.useFakeTimers()
  fixture.inputs.mockClear()
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const status = { routing: 'settings', speaker: 'ready', microphone: 'ready', camera: 'approval' }
  fixture.inputs.mockResolvedValue(status)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  try {
    await flush()
    const settings = nodes(page.root).find(n => n.tag === 'button' && content(n).trim() === 'device_discovery.open_system_settings')!
    click(settings)
    await flush()
    fixture.inputs.mockResolvedValue({ ...status, camera: 'notDetected' })
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).toContain('hardware_camera_not_detected')

    fixture.inputs.mockRejectedValueOnce(new Error('Camera status temporarily unavailable'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(fixture.inputs).toHaveBeenCalledTimes(3)
    expect(content(page.root)).toContain('hardware_camera_not_detected')

    fixture.inputs.mockResolvedValue({ ...status, camera: 'ready' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(content(page.root)).not.toContain('hardware_camera_not_detected')
    expect(content(page.root)).not.toContain('device_discovery.open_system_settings')

    const completedChecks = fixture.inputs.mock.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(fixture.inputs).toHaveBeenCalledTimes(completedChecks)
  } finally {
    page.unmount()
    fixture.inputs.mockRestore()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it.each([
  ['Camera phone', 2, 'CAMERA_NOT_DETECTED', 'hardware_camera_not_detected'],
  ['Camera phone', 2, 'CAMERA_START_FAILED', 'hardware_camera_start_failed'],
  ['Mic phone', 1, 'MICROPHONE_OPEN_FAILED', 'hardware_microphone_open_failed'],
] as const)('explains %s stream failure %s %s and releases the phone session', async (phone, index, code, message) => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  fixture.inputs.mockResolvedValue({ routing: 'settings', speaker: 'ready', microphone: 'ready', camera: 'ready' })
  fixture.start.mockResolvedValueOnce({ id: 'pending', status: 'READY' })
  fixture.startAudio.mockRejectedValueOnce(code)
  fixture.stop.mockResolvedValueOnce(true)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (label: string) => nodes(page.root).filter(n => n.tag === 'button' && content(n).trim() === label)
  try {
    await flush()
    click(buttons(phone)[0])
    await flush()
    click(buttons('connect')[index])
    await flush()
    expect(fixture.stop).toHaveBeenCalledWith(index === 2 ? 'input' : 'mic', 'pending')
    expect(content(page.root)).toContain(message)
    expect(content(page.root)).not.toContain(code)
    expect(buttons('device_discovery.open_system_settings')).toHaveLength(code === 'CAMERA_NOT_DETECTED' ? 1 : 0)
  } finally {
    fixture.inputs.mockRestore()
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('requests each missing permission from the selected peer and follows access updates while active', async () => {
  vi.stubGlobal('window', new EventTarget())
  vi.useFakeTimers()
  const features = ['HARDWARE_SPEAKER', 'HARDWARE_MICROPHONE', 'HARDWARE_CAMERA'] as const
  fixture.saved.mockReturnValueOnce({ speaker: 'one', microphone: 'one', camera: 'one' })
  fixture.request.mockResolvedValue({ data: { requestAccess: true } })
  fixture.access.mockReset().mockResolvedValue([])
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const candidates = vi.spyOn(hardware, 'hardwareCandidates').mockReturnValue([phone('one')])
  const load = vi.spyOn(hardware, 'loadHardwareTarget').mockImplementation(async () =>
    ({ id: 'one', name: 'Phone', deviceType: DeviceType.PHONE, app: { capabilities: [...features], access: [] } }))
  const active = ref(true)
  const Card = clientTemplate(View, 'src/views/home/HardwareSharingCard.vue')
  const page = renderView({ setup: () => () => h(KeepAlive, () => active.value ? h(Card) : null) })
  const links = () => nodes(page.root).filter(n => n.tag === 'button' && content(n).trim() === 'hardware_request_access')
  try {
    await flush()
    expect(links()).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(60000)
    expect(fixture.access).toHaveBeenCalledTimes(1)
    links().forEach(click)
    await flush()
    expect(fixture.request.mock.calls).toEqual(features.map(feature => [{ id: 'one' }, 'requestAccess', { feature }]))
    expect(links()).toHaveLength(3)
    expect(fixture.access).toHaveBeenCalledTimes(1)
    fixture.access.mockResolvedValue([...features])
    fixture.pushed!()
    await flush()
    expect(links()).toHaveLength(0)
    expect(fixture.access).toHaveBeenCalledWith('one')
    expect(fixture.access).toHaveBeenCalledTimes(2)
    fixture.access.mockResolvedValue(features.slice(1))
    fixture.attached!()
    await flush()
    expect(links()).toHaveLength(1)
    let finish!: (value: string[]) => void
    fixture.access.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    fixture.pushed!()
    active.value = false
    await flush()
    expect(fixture.pushed).toBeUndefined()
    await vi.advanceTimersByTimeAsync(60000)
    expect(fixture.access).toHaveBeenCalledTimes(4)
    active.value = true
    await flush()
    finish([...features])
    await flush()
    expect(links()).toHaveLength(1)
    expect(load).toHaveBeenCalledTimes(2)
    expect(fixture.access).toHaveBeenCalledTimes(5)
  } finally {
    page.unmount()
    vi.useRealTimers()
    fixture.access.mockReset()
    candidates.mockRestore()
    load.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('opens Windows sound settings and tracks the active loopback source', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  vi.stubGlobal('window', new EventTarget())
  fixture.inputs.mockResolvedValue({ routing: 'loopback', speaker: 'installed', microphone: 'installed', camera: 'ready' })
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const session = { id: 'output', peerId: 'host', type: 'SPEAKER', status: 'READY', closeReason: null }
  fixture.start.mockResolvedValue(session)
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const button = (text: string) => nodes(page.root).find(node => node.tag === 'button' && content(node).trim() === text)
  try {
    await flush()
    click(button('Test tablet')!)
    await flush()
    click(button('connect')!)
    await flush()
    fixture.readOutput.mockResolvedValue({ output: 'selected', source: 'Realtek Audio' })
    fixture.events?.({ ...session, status: 'ACTIVE' })
    await flush()
    const gear = nodes(page.root).find(node => node.props['aria-label'] === 'hardware_open_sound_settings')
    click(gear!)
    expect(fixture.soundSettings).toHaveBeenCalledWith('loopback')
    expect(content(page.root)).toContain('Realtek Audio')
    fixture.readOutput.mockResolvedValue({ output: 'selected', source: 'USB Audio' })
    await vi.advanceTimersByTimeAsync(1500)
    await flush()
    expect(content(page.root)).toContain('USB Audio')
    expect(content(page.root)).not.toContain('Realtek Audio')
  } finally {
    page.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

const phone = (id: string, port = 8443) => ({ id, name: id, port, ip: 'example.test', status: PeerStatus.PAIRED, online: true, deviceType: DeviceType.PHONE }) as LoginPeer
const speakerResult = { data: { app: { capabilities: ['HARDWARE_SPEAKER'], access: [] } } }

async function mountTargets(peers: LoginPeer[]) {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue({ output: 'available' })
  const real = await vi.importActual<typeof hardware>('@/views/home/hardware-sharing')
  const spies = (['hardwareCandidates', 'loadHardwareTarget', 'retainOfflineTargets'] as const).map(key => vi.spyOn(hardware, key).mockImplementation(real[key]))
  loginPeers.value = peers
  const active = ref(true)
  const Card = clientTemplate(View, 'src/views/home/HardwareSharingCard.vue')
  const page = renderView({ setup: () => () => h(KeepAlive, () => active.value ? h(Card) : null) })
  return { active, text: () => content(page.root), close() {
    page.unmount()
    spies.forEach(spy => spy.mockRestore())
    loginPeers.value = []
    vi.mocked(nativeGqlFetch).mockReset()
    vi.unstubAllGlobals()
  } }
}

it('shows a fast phone while another is pending and ignores a stale address response', async () => {
  let finish!: (value: typeof speakerResult) => void
  const fetch = vi.mocked(nativeGqlFetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue(speakerResult)
  const page = await mountTargets([phone('Slow'), phone('Fast')])
  try {
    await flush()
    expect(page.text()).toContain('Fast')
    expect(page.text()).not.toContain('Slow')
    loginPeers.value = [{ ...phone('Slow'), ip: 'new.example.test' }, phone('Fast')]
    await flush()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(page.text()).toContain('Slow')
    finish({ data: { app: { capabilities: [], access: [] } } })
    await flush()
    expect(page.text()).toContain('Slow')
  } finally { page.close() }
})

it('rechecks a moved phone without querying unchanged peers', async () => {
  const fetch = vi.mocked(nativeGqlFetch).mockResolvedValue(speakerResult)
  const page = await mountTargets([phone('Moved'), phone('Stable')])
  try {
    await flush()
    loginPeers.value = [phone('Moved', 9443), phone('Stable')]
    await flush()
    expect(fetch.mock.calls.map(call => call[3])).toEqual(['Moved', 'Stable', 'Moved'].map(peerId => ({ kind: 'PEER', peerId })))
  } finally { page.close() }
})

it('retries only failed lookups on a fresh peer snapshot and stops work while inactive', async () => {
  vi.useFakeTimers()
  const fetch = vi.mocked(nativeGqlFetch).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { app: { capabilities: [], access: [] } } }).mockResolvedValue(speakerResult)
  const snapshot = () => [phone('Recovered'), phone('Unsupported')]
  const page = await mountTargets(snapshot())
  try {
    await flush()
    await vi.advanceTimersByTimeAsync(60000)
    expect(fetch).toHaveBeenCalledTimes(2)
    loginPeers.value = snapshot()
    await flush()
    expect(page.text()).toContain('Recovered')
    expect(fetch).toHaveBeenCalledTimes(3)
    loginPeers.value = snapshot()
    await flush()
    expect(fetch).toHaveBeenCalledTimes(3)
    page.active.value = false
    await flush()
    loginPeers.value = [phone('Added')]
    await flush()
    expect(fetch).toHaveBeenCalledTimes(3)
    page.active.value = true
    await flush()
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(page.text()).toContain('Added')
    expect(page.text()).not.toContain('Recovered')
  } finally { page.close(); vi.useRealTimers() }
})

it('keeps four lookups in flight and drops queued devices when leaving the page', async () => {
  const pending: Array<(value: typeof speakerResult) => void> = []
  const fetch = vi.mocked(nativeGqlFetch).mockImplementation(() => new Promise(resolve => pending.push(resolve)))
  const page = await mountTargets(['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Last'].map(id => phone(id)))
  try {
    await flush()
    expect(fetch).toHaveBeenCalledTimes(4)
    pending[1](speakerResult)
    await flush()
    expect(page.text()).toContain('Second')
    expect(fetch).toHaveBeenCalledTimes(5)
    loginPeers.value = loginPeers.value.map(peer => peer.id === 'First' ? { ...peer, port: 9443 } : peer)
    await flush()
    expect(fetch).toHaveBeenCalledTimes(5)
    page.active.value = false
    await flush()
    pending.forEach(resolve => resolve(speakerResult))
    await flush()
    expect(fetch).toHaveBeenCalledTimes(5)
  } finally { page.close() }
})

it('retains offline devices, rechecks them on return and drops revoked devices immediately', async () => {
  const fetch = vi.mocked(nativeGqlFetch).mockResolvedValue(speakerResult)
  const page = await mountTargets([phone('Returning'), phone('Revoked')])
  try {
    await flush()
    expect(page.text()).toContain('Revoked')
    loginPeers.value = [{ ...phone('Returning'), online: false }, { ...phone('Revoked'), status: PeerStatus.UNPAIRED }]
    await flush()
    expect(page.text()).toContain('Returning')
    expect(page.text()).not.toContain('Revoked')
    expect(fetch).toHaveBeenCalledTimes(2)
    loginPeers.value = [phone('Returning')]
    await flush()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(page.text()).toContain('Returning')
  } finally { page.close() }
})

it.each([
  ['ready', true],
  ['output', false],
  ['ready', false],
] as const)('shows the actual Windows microphone for cable=%s, usesCable=%s', async (cable, usesCable) => {
  vi.stubGlobal('window', new EventTarget())
  const status = { routing: 'loopback', speaker: 'installed', microphone: 'installed', camera: 'ready', cable }
  fixture.inputs.mockResolvedValue({ ...status, usesCable: cable === 'ready' })
  fixture.startAudio.mockClear()
  fixture.start.mockImplementation(async (id, type) => ({ id, type, status: 'READY' }))
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (name: string) => nodes(page.root).filter(node => node.tag === 'button' && content(node).trim() === name)
  const expected = usesCable ? 'hardware_cable_record' : 'hardware_windows_microphone'
  const other = usesCable ? 'hardware_windows_microphone' : 'hardware_cable_record'
  try {
    await flush()
    expect(nodes(page.root).some(node => node.tag === 'input' && node.props.type === 'checkbox')).toBe(false)
    expect(content(page.root).includes('hardware_cable_conflict')).toBe(cable === 'output')
    click(buttons('Mic phone')[0])
    await flush()
    fixture.inputs.mockResolvedValue({ ...status, usesCable })
    click(buttons('connect')[1])
    await flush()
    expect(fixture.startAudio).toHaveBeenCalledWith('mic', 'mic', 'MICROPHONE')
    expect(content(page.root)).toContain(expected)
    expect(content(page.root)).not.toContain(other)
    click(helpIcon(page.root))
    await flush()
    expect(content(page.root).split(expected)).toHaveLength(3)
    expect(content(page.root)).not.toContain(other)
  } finally {
    page.unmount()
    fixture.inputs.mockRestore()
    vi.unstubAllGlobals()
  }
})

it.each([
  ['missing', false, 'hardware_install_component'],
  ['ready', true, 'hardware_update_driver'],
] as const)('verifies Windows microphone setup for %s, update=%s before allowing Connect', async (cable, microphoneUpdateAvailable, action) => {
  vi.stubGlobal('window', new EventTarget())
  const status = { routing: 'loopback', speaker: 'installed', microphone: 'installed', camera: 'ready', cable, microphoneUpdateAvailable }
  fixture.inputs.mockResolvedValue(status)
  fixture.openCable.mockReset()
  fixture.installer.mockClear()
  fixture.start.mockClear()
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (name: string) => nodes(page.root).filter(node => node.tag === 'button' && content(node).trim() === name)
  try {
    await flush()
    click(buttons('Mic phone')[0])
    await flush()
    expect(buttons(action)).toHaveLength(1)
    if (cable === 'missing') {
      click(helpIcon(page.root))
      await flush()
      const section = nodes(page.root).find(node => node.tag === 'section' && node.children.some(child => child.tag === 'h3' && content(child).includes('hardware_microphone')))
      expect(content(section!)).toContain('hardware_cable_setup')
      expect(content(section!)).toContain('hardware_install_component')
      click(buttons('close')[0])
      await flush()
    }
    expect(buttons('connect')).toHaveLength(2)
    expect(fixture.openCable).not.toHaveBeenCalled()
    fixture.openCable.mockRejectedValueOnce('DRIVER_UNVERIFIED')
    click(buttons(action)[0])
    await flush()
    expect(content(page.root)).toContain('hardware_audio_failed')
    expect(buttons('connect')).toHaveLength(2)
    // Even a successful exit with no device or the old version must be retriable.
    click(buttons(action)[0])
    await flush()
    expect(content(page.root)).toContain('hardware_audio_failed')
    expect(buttons('connect')).toHaveLength(2)
    const unverifiable = { ...status, cable: 'ready', cableVerified: false, microphoneUpdateAvailable: false }
    fixture.inputs.mockResolvedValue(unverifiable)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(buttons('connect')).toHaveLength(2)
    fixture.inputs.mockResolvedValue(status)
    window.dispatchEvent(new Event('focus'))
    await flush()
    let finish!: () => void
    fixture.openCable.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    click(buttons(action)[0])
    click(buttons(action)[0])
    await flush()
    expect(buttons(action)[0].props.disabled).toBe(true)
    expect(fixture.openCable).toHaveBeenCalledTimes(3)
    const ready = { ...status, cable: 'ready', cableVerified: true, microphoneUpdateAvailable: false, usesCable: true }
    fixture.inputs.mockResolvedValue(ready)
    finish()
    await flush()
    expect(buttons(action)).toHaveLength(0)
    expect(content(page.root)).not.toContain('hardware_audio_failed')
    expect(buttons('connect')).toHaveLength(3)
    expect(fixture.installer).not.toHaveBeenCalled()
    expect(fixture.start).not.toHaveBeenCalled()
  } finally {
    page.unmount()
    fixture.inputs.mockRestore()
    fixture.openCable.mockReset()
    vi.unstubAllGlobals()
  }
})
