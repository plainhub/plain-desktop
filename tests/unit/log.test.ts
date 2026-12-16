import { expect, it, vi } from 'vitest'
import { debugLog } from '@/lib/log'

it('checks the current PlainApp log switch on every call', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.stubGlobal('window', {})
  try {
    debugLog('off')
    window.__PLAIN_LOG__ = true
    debugLog('enabled')
    window.__PLAIN_LOG__ = false
    debugLog('disabled')
    expect(log.mock.calls).toEqual([['enabled']])
  } finally {
    log.mockRestore()
    vi.unstubAllGlobals()
  }
})
