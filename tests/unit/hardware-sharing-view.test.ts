import DeviceSelect from '@/components/DeviceSelect.vue'
import { h } from 'vue'
import { expect, it, vi } from 'vitest'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const fixture = vi.hoisted(() => ({
  empty: false,
  inputs: vi.fn(async () => ({ speaker: 'ready', microphone: 'ready', camera: 'ready' })),
  activate: vi.fn(),
  events: undefined as ((session: any) => void) | undefined,
  start: vi.fn(),
  stop: vi.fn(),
  startAudio: vi.fn(),
  stopAudio: vi.fn(),
  readOutput: vi.fn(),
  soundSettings: vi.fn(),
  installer: vi.fn(),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/device/login-peers', () => ({ preloadLoginPeers: async () => {} }))
vi.mock('@/lib/api/subscription-connection', () => ({ openNative: vi.fn() }))
vi.mock('@/lib/api/subscription-client', () => ({
  SubscriptionClient: class {
    private ready?: () => void
    setOperations() {}
    onConnectionChange() { return () => {} }
    subscribe(_: string, next: (session: any) => void, _end: () => void, ready: () => void) {
      fixture.events = next
      this.ready = ready
      return () => {}
    }
    start() { this.ready?.() }
    stop() {}
  },
}))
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
vi.mock('@/components/base/VTextButton.vue', () => ({
  default: { setup: (_: any, { slots }: any) => () => h('button', slots.default()) },
}))
vi.mock('@/components/base/VOutlinedButton.vue', () => ({
  default: { setup: (_: any, { slots }: any) => () => h('button', slots.default()) },
}))
vi.mock('@/views/home/hardware-sharing', () => ({
  hardwareCandidates: () => [],
  loadHardwareTargets: async () => fixture.empty ? [] : [
    { id: 'shared', name: 'Shared', app: { capabilities: ['HARDWARE_SPEAKER', 'HARDWARE_MICROPHONE'], access: ['HARDWARE_SPEAKER', 'HARDWARE_MICROPHONE'] } },
    { id: 'input', name: 'Camera phone', app: { capabilities: ['HARDWARE_CAMERA'], access: ['HARDWARE_CAMERA'] } },
    { id: 'mic', name: 'Mic phone', app: { capabilities: ['HARDWARE_MICROPHONE'], access: ['HARDWARE_MICROPHONE'] } },
    { id: 'phone', name: 'Test phone', app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] } },
    { id: 'tablet', name: 'Test tablet', app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] } },
  ],
  retainOfflineTargets: (found: unknown[]) => found,
  readHardwareSessions: async () => [],
  startHardware: fixture.start,
  stopHardware: fixture.stop,
  startStream: fixture.startAudio,
  stopStream: fixture.stopAudio,
  readSpeakerOutput: fixture.readOutput,
  openSoundSettings: fixture.soundSettings,
  readInputStatus: fixture.inputs,
  activateCamera: fixture.activate,
  openDriverPackage: fixture.installer,
}))

import View from '@/views/home/HardwareSharingCard.vue'

clientTemplate(DeviceSelect, 'src/components/DeviceSelect.vue')

it('selects a speaker device but still asks for the Mac output after an ACTIVE event', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', new EventTarget())
  const ready = { id: 'session', peerId: 'host', type: 'SPEAKER', status: 'READY', closeReason: null }
  fixture.readOutput.mockResolvedValue('available')
  fixture.start.mockResolvedValue(ready)
  fixture.stop.mockResolvedValue(true)
  const page = renderView(clientTemplate(View, "src/views/home/HardwareSharingCard.vue"))
  const button = (label: string) => nodes(page.root).find(entry => entry.tag === 'button' && content(entry).trim() === label)!
  try {
    await flush()
    click(button('Test tablet'))
    await flush()
    click(button('connect'))
    await flush()
    expect(fixture.start).toHaveBeenCalledWith('tablet', 'SPEAKER')
    expect(fixture.startAudio).toHaveBeenCalledWith('tablet', 'session', 'SPEAKER')
    expect(content(page.root)).toContain('hardware_speaker_waiting_audio')
    expect(content(page.root)).not.toContain('hardware_system_playing')
    fixture.events?.({ ...ready, status: 'ACTIVE' })
    await flush()
    expect(content(page.root)).toContain('hardware_select_system_output')
    expect(content(page.root)).not.toContain('hardware_system_playing')
    const status = () => nodes(page.root).find(node => node.props.class?.split(' ').includes('session'))!.props.class
    expect(status()).toContain('pending')
    expect(status()).not.toContain('active')
    click(button('hardware_select_system_output'))
    await flush()
    expect(fixture.soundSettings).toHaveBeenCalled()
    fixture.readOutput.mockResolvedValue('selected')
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).toContain('hardware_system_playing')
    expect(status()).toContain('active')
    click(button('hardware_disconnect'))
    await flush()
    expect(fixture.stopAudio).toHaveBeenCalled()
    expect(fixture.stop).toHaveBeenCalledWith('tablet', 'session')
    expect(content(page.root)).not.toContain('hardware_system_playing')
    expect(content(page.root)).toContain('hardware_restore_system_output')
  } finally {
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('offers the installer instead of connecting when Core Audio has not registered the output', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.start.mockClear()
  fixture.installer.mockClear().mockResolvedValue(undefined)
  fixture.inputs.mockResolvedValueOnce({ speaker: 'missing', microphone: 'ready', camera: 'ready' })
  fixture.readOutput.mockResolvedValue('missing')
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

it('connects each input independently and ignores events for a different kind', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue('available')
  fixture.start.mockImplementation(async (id, type) => ({ id, type, status: 'READY' }))
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  const buttons = (text: string) => nodes(page.root).filter(item => item.tag === 'button' && content(item) === text)
  try {
    await flush()
    expect(content(page.root)).toContain('hardware_sharing')
    expect(buttons('Mic phone')).toHaveLength(1)
    click(buttons('Mic phone')[0])
    await flush()
    click(buttons('connect')[1])
    await flush()
    expect(fixture.startAudio).toHaveBeenCalledWith('mic', 'mic', 'MICROPHONE')
    click(buttons('Camera phone')[0])
    await flush()
    click(buttons('connect')[1])
    await flush()
    expect(fixture.startAudio).toHaveBeenCalledWith('input', 'input', 'CAMERA')
    fixture.events?.({ id: 'mic', type: 'MICROPHONE', status: 'CLOSED' })
    await flush()
    expect(buttons('hardware_disconnect')).toHaveLength(2)
    click(buttons('hardware_disconnect')[1])
    await flush()
    expect(fixture.stopAudio).toHaveBeenCalledWith('CAMERA')
    expect(buttons('hardware_disconnect')).toHaveLength(1)
  } finally {
    page.unmount()
    vi.unstubAllGlobals()
  }
})

it('restores the second input on a selected peer without opening a second subscription', async () => {
  vi.stubGlobal('window', new EventTarget())
  fixture.readOutput.mockResolvedValue('available')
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
  fixture.readOutput.mockResolvedValue('available')
  const page = renderView(clientTemplate(View, 'src/views/home/HardwareSharingCard.vue'))
  try {
    await flush()
    for (const key of ['speaker', 'microphone', 'camera', 'no_devices']) {
      expect(content(page.root)).toContain('hardware_' + key)
    }
    expect(nodes(page.root).filter(item => item.props.class === 'controls').flatMap(item => nodes(item).filter(n => n.tag === 'button'))).toHaveLength(0)
    fixture.inputs.mockResolvedValueOnce({ speaker: 'missing', microphone: 'ready', camera: 'ready' })
    fixture.readOutput.mockResolvedValue('missing')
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
  fixture.readOutput.mockResolvedValue('available')
  fixture.inputs.mockResolvedValue({ speaker: 'inUse', microphone: 'missing', camera: 'enable' })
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
    fixture.inputs.mockResolvedValue({ speaker: 'ready', microphone: 'ready', camera: 'unavailable' })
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
