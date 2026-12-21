import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

it('opens audio only for the timer chime and releases it when the tone ends', async () => {
  const close = vi.fn().mockResolvedValue(undefined)
  const parameter = { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }
  const oscillator = {
    connect: vi.fn(), start: vi.fn(), stop: vi.fn(), frequency: parameter,
    onended: null as (() => void) | null,
  }
  const Audio = vi.fn(class {
    currentTime = 1
    createOscillator = () => oscillator
    createGain = () => ({ connect: vi.fn(), gain: parameter })
    close = close
  })
  vi.stubGlobal('window', { AudioContext: Audio })
  const { playNotificationSound } = await import('@/utils/pomodoro')
  expect(Audio).not.toHaveBeenCalled()
  playNotificationSound()
  expect(Audio).toHaveBeenCalledTimes(1)
  expect(oscillator.start).toHaveBeenCalledWith(1)
  expect(oscillator.stop).toHaveBeenCalledWith(1.3)
  expect(close).not.toHaveBeenCalled()
  oscillator.onended?.()
  expect(close).toHaveBeenCalledTimes(1)
})
