import { h } from 'vue'
import { expect, it, vi } from 'vitest'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const fixture = vi.hoisted(() => ({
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
vi.mock('@/components/base/VOutlinedButton.vue', () => ({
  default: { setup: (_: any, { slots }: any) => () => h('button', slots.default()) },
}))
vi.mock('@/views/home/speaker', () => ({
  speakerCandidates: () => [],
  loadSpeakerTargets: async () => [
    { id: 'phone', name: 'Test phone', allowed: true },
    { id: 'tablet', name: 'Test tablet', allowed: true },
  ],
  retainOfflineSpeakers: (found: unknown[]) => found,
  readSpeakerSessions: async () => [],
  startSpeaker: fixture.start,
  stopSpeaker: fixture.stop,
  startSpeakerAudio: fixture.startAudio,
  stopSpeakerAudio: fixture.stopAudio,
  readSpeakerOutput: fixture.readOutput,
  openSoundSettings: fixture.soundSettings,
  openSpeakerInstaller: fixture.installer,
}))

import View from '@/views/home/SpeakerCard.vue'

it('selects a speaker device but still asks for the Mac output after an ACTIVE event', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('window', new EventTarget())
  const ready = { id: 'session', peerId: 'host', type: 'SPEAKER', status: 'READY', closeReason: null }
  fixture.readOutput.mockResolvedValue('available')
  fixture.start.mockResolvedValue(ready)
  fixture.stop.mockResolvedValue(true)
  const page = renderView(clientTemplate(View, "src/views/home/SpeakerCard.vue"))
  const button = (label: string) => nodes(page.root).find(entry => entry.tag === 'button' && content(entry) === label)!
  try {
    await flush()
    click(button('Test tablet'))
    await flush()
    click(button('connect'))
    await flush()
    expect(fixture.start).toHaveBeenCalledWith('tablet')
    expect(fixture.startAudio).toHaveBeenCalledWith('tablet', 'session')
    expect(content(page.root)).toContain('hardware_speaker_waiting_audio')
    expect(content(page.root)).not.toContain('hardware_system_playing')
    fixture.events?.({ ...ready, status: 'ACTIVE' })
    await flush()
    expect(content(page.root)).toContain('hardware_select_system_output')
    expect(content(page.root)).not.toContain('hardware_system_playing')
    click(button('hardware_open_sound_settings'))
    await flush()
    expect(fixture.soundSettings).toHaveBeenCalled()
    fixture.readOutput.mockResolvedValue('selected')
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(content(page.root)).toContain('hardware_system_playing')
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
  fixture.readOutput.mockResolvedValue('missing')
  const card = renderView(clientTemplate(View, 'src/views/home/SpeakerCard.vue'))
  try {
    await flush()
    click(nodes(card.root).find(item => item.tag === 'button' && content(item) === 'hardware_install_component')!)
    await flush()
    expect(fixture.installer).toHaveBeenCalledOnce()
    expect(fixture.start).not.toHaveBeenCalled()
    expect(nodes(card.root).some(item => item.tag === 'button' && content(item) === 'connect')).toBe(false)
  } finally {
    card.unmount()
    vi.unstubAllGlobals()
  }
})
