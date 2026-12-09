import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openInteractiveTerminal } from '@/views/terminal/terminal-api'
import type { SubscriptionCallbacks } from '@/lib/api/subscription-connection'
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/strutil'

const api = vi.hoisted(() => ({
  request: vi.fn(),
  openConnection: vi.fn(),
  send: vi.fn(),
  close: vi.fn(),
}))

vi.mock('@/lib/api/gql-client', () => ({ bindGraphqlClient: () => api.request }))
vi.mock('@/lib/api/subscription-connection', () => ({ openSubscriptionConnection: api.openConnection }))

let wire: SubscriptionCallbacks
const emit = (terminal: { type: string; id?: string; data?: string; exitCode?: number; cols?: number; rows?: number }) => {
  wire.message({ type: 'next', id: 'terminal', payload: { data: { terminal } } })
}
const opened = (cols = 80) => emit({ type: 'OPENED', id: 'pty-1', cols, rows: 24 })
const replayed = () => emit({ type: 'REPLAYED' })
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

beforeEach(() => {
  vi.resetAllMocks()
  api.openConnection.mockImplementation((callbacks: SubscriptionCallbacks) => {
    wire = callbacks
    return { send: api.send, close: api.close }
  })
  api.request.mockImplementation(async (query: string) => query.includes('terminalInput(')
    ? { data: { terminalInput: true } }
    : { data: { terminalResize: true } })
})

function connect() {
  const state = { opened: vi.fn(), resized: vi.fn(), replayed: vi.fn(), output: vi.fn(), ended: vi.fn() }
  const pty = openInteractiveTerminal({ cols: 80, rows: 24 }, state)
  wire.opened()
  return { state, pty }
}

describe('interactive terminal transport', () => {
  it('subscribes once with dimensions and only writes after REPLAYED', async () => {
    const { state, pty } = connect()
    wire.opened()
    expect(api.send).toHaveBeenCalledExactlyOnceWith({
      type: 'subscribe',
      id: 'terminal',
      payload: { query: expect.stringContaining('terminal(cols: $cols, rows: $rows)'), variables: { cols: 80, rows: 24 } },
    })
    expect(pty.write(Uint8Array.of(3))).toBe(false)
    opened()
    expect(state.opened).toHaveBeenCalledExactlyOnceWith({ cols: 80, rows: 24 })
    expect(pty.write(Uint8Array.of(3))).toBe(false)
    replayed()
    expect(state.replayed).toHaveBeenCalledOnce()
    expect(pty.write(Uint8Array.of(3, 0x1b, 0x5b, 0x41))).toBe(true)
    await flush()
    expect(api.request).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('terminalInput('), { id: 'pty-1', data: 'AxtbQQ==' })
  })

  it('does not start after the page closes during the handshake', () => {
    const state = { opened: vi.fn(), resized: vi.fn(), replayed: vi.fn(), output: vi.fn(), ended: vi.fn() }
    const pty = openInteractiveTerminal({ cols: 80, rows: 24 }, state)
    pty.close()
    wire.opened()
    opened()
    expect(api.send).not.toHaveBeenCalled()
    expect(api.close).toHaveBeenCalledOnce()
    expect(state.opened).not.toHaveBeenCalled()
  })

  it('delivers PTY data as raw bytes without losing split UTF-8 or escape sequences', () => {
    const { state } = connect()
    opened()
    for (const bytes of [[0xe4, 0xbd], [0xa0, 0x1b, 0x5b], [0x34, 0x6d, 0xff]]) {
      emit({ type: 'OUTPUT', data: arrayBufferToBase64(Uint8Array.from(bytes).buffer) })
    }
    expect(state.output.mock.calls.map(([bytes]) => [...bytes])).toEqual([[0xe4, 0xbd], [0xa0, 0x1b, 0x5b], [0x34, 0x6d, 0xff]])
    emit({ type: 'EXITED', exitCode: 7 })
    expect(state.ended).toHaveBeenCalledExactlyOnceWith({ type: 'exited', code: 7 })
    expect(api.close).toHaveBeenCalledOnce()
  })

  it('splits a paste into ordered 8 KiB requests and applies only the newest adjacent resize', async () => {
    let acknowledge!: () => void
    api.request.mockImplementationOnce(() => new Promise(resolve => { acknowledge = () => resolve({ data: { terminalInput: true } }) }))
    const { pty } = connect()
    opened()
    replayed()
    const paste = new Uint8Array(8193).fill(0x6e)
    paste[8192] = 0xee
    expect(pty.write(paste)).toBe(true)
    pty.resize({ cols: 90, rows: 24 })
    pty.resize({ cols: 100, rows: 26 })
    expect(api.request).toHaveBeenCalledTimes(1)
    expect(base64ToArrayBuffer(api.request.mock.calls[0][1].data)).toHaveLength(8192)
    acknowledge()
    await flush()
    expect(api.request).toHaveBeenCalledTimes(3)
    expect([...base64ToArrayBuffer(api.request.mock.calls[1][1].data)]).toEqual([0xee])
    expect(api.request.mock.calls[2][1]).toEqual({ id: 'pty-1', cols: 100, rows: 26 })
  })

  it('uses the last replayed size rather than the subscription size when requesting a live resize', async () => {
    const { state, pty } = connect()
    opened(96)
    for (const cols of [112, 124, 136]) {
      emit({ type: 'RESIZED', cols, rows: 24 })
      pty.resize({ cols: 160, rows: 24 })
    }
    expect(state.resized.mock.calls.map(([size]) => size.cols)).toEqual([112, 124, 136])
    expect(api.request).not.toHaveBeenCalled()

    replayed()
    pty.resize({ cols: 80, rows: 24 })
    pty.resize({ cols: 80, rows: 24 })
    await flush()
    expect(api.request).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('terminalResize('), {
      id: 'pty-1', cols: 80, rows: 24,
    })
  })

  it('rejects a paste beyond its queue limit and never reopens or replays on disconnect', async () => {
    let acknowledge!: () => void
    api.request.mockImplementationOnce(() => new Promise(resolve => { acknowledge = () => resolve({ data: { terminalInput: true } }) }))
    const { state, pty } = connect()
    opened()
    replayed()
    expect(pty.write(new Uint8Array(64 * 1024 + 1))).toBe(false)
    expect(api.request).not.toHaveBeenCalled()
    expect(pty.write(Uint8Array.of(0x61))).toBe(true)
    expect(pty.write(Uint8Array.of(0x62))).toBe(true)
    wire.dropped(new Error('offline'))
    acknowledge()
    await flush()
    expect(state.ended).toHaveBeenCalledExactlyOnceWith({ type: 'disconnected' })
    expect(pty.write(Uint8Array.of(0x63))).toBe(false)
    expect(api.request).toHaveBeenCalledTimes(1)
    expect(api.openConnection).toHaveBeenCalledOnce()
    expect(api.close).toHaveBeenCalledOnce()
  })

  it.each(['start', 'input'])('reports a permission denial during %s', async (when) => {
    const { state, pty } = connect()
    const errors = [{ message: 'NO_PERMISSION', extensions: { code: 'NO_PERMISSION' } }]
    if (when === 'start') {
      wire.message({ type: 'error', id: 'terminal', payload: errors })
    } else {
      api.request.mockResolvedValueOnce({ errors })
      opened()
      replayed()
      pty.write(Uint8Array.of(1))
      await flush()
    }
    expect(state.ended).toHaveBeenCalledExactlyOnceWith({ type: 'denied' })
    expect(api.close).toHaveBeenCalledOnce()
  })

  it('closes after a rejected mutation and drops all queued input', async () => {
    api.request.mockResolvedValueOnce({ data: { terminalInput: false } })
    const { state, pty } = connect()
    opened()
    replayed()
    pty.write(Uint8Array.of(1))
    pty.write(Uint8Array.of(2))
    await flush()
    expect(api.request).toHaveBeenCalledTimes(1)
    expect(state.ended).toHaveBeenCalledExactlyOnceWith({ type: 'disconnected' })
    expect(api.close).toHaveBeenCalledOnce()
  })
})
