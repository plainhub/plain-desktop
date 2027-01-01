import { afterEach, expect, it, vi } from 'vitest'
import { installMacFocusRing } from '@/lib/mac-focus-ring'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/native-invoke', () => ({ invoke }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  invoke.mockReset()
})

function start() {
  vi.useFakeTimers()
  const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
  const classes = new Set<string>()
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', { documentElement: { classList: {
    add: (name: string) => classes.add(name),
    remove: (name: string) => classes.delete(name),
    toggle: (name: string, enabled: boolean) => enabled ? classes.add(name) : classes.delete(name),
  } } })
  installMacFocusRing()
  const tab = () => win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Tab' }))
  return { win, tab, visible: () => classes.has('voiceover-keyboard') }
}

it('requires VoiceOver and keyboard navigation and clears the ring when VoiceOver stops', async () => {
  const { tab, visible } = start()
  expect(visible()).toBe(false)
  invoke.mockResolvedValue(false)
  tab()
  await vi.advanceTimersByTimeAsync(0)
  expect(visible()).toBe(false)
  invoke.mockResolvedValue(true)
  tab()
  await vi.advanceTimersByTimeAsync(0)
  expect(visible()).toBe(true)
  invoke.mockResolvedValue(false)
  await vi.advanceTimersByTimeAsync(1000)
  expect(visible()).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['pointerdown', 'blur'])('ignores pending VoiceOver replies after %s', async (type) => {
  const { win, tab, visible } = start()
  invoke.mockResolvedValue(true)
  tab()
  win.dispatchEvent(new Event(type))
  await vi.advanceTimersByTimeAsync(0)
  expect(visible()).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})
