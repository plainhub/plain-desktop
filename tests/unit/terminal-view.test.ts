import { beforeEach, expect, it, vi } from 'vitest'
import TerminalView from '@/views/terminal/TerminalView.vue'
import type { TerminalCallbacks } from '@/views/terminal/terminal-api'
import { h } from 'vue'
import emitter from '@/plugins/eventbus.js'
import type { ITerminalOptions } from '@xterm/xterm'
import { clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const mock = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  resize: vi.fn(),
  send: vi.fn(() => true),
  render: vi.fn(),
  setSize: vi.fn(),
  pendingWrites: [] as (() => void)[],
  closeRenderer: vi.fn(),
  focus: vi.fn(),
  stopAccess: vi.fn(),
  accessUpdated: undefined as (() => void) | undefined,
  callbacks: undefined as TerminalCallbacks | undefined,
  options: undefined as ITerminalOptions | undefined,
  typeText: undefined as ((data: string) => void) | undefined,
  typeBinary: undefined as ((data: string) => void) | undefined,
}))

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    textarea = { setAttribute() {} }
    element = {
      querySelector: (selector: string) => selector === '.xterm-screen'
        ? { getBoundingClientRect: () => ({ width: this.cols * 8, height: this.rows * 16 }) }
        : undefined,
    }
    constructor(public options: ITerminalOptions) { mock.options = options }
    open() {}
    onData(callback: (data: string) => void) { mock.typeText = callback }
    onBinary(callback: (data: string) => void) { mock.typeBinary = callback }
    resize(cols: number, rows: number) { this.cols = cols; this.rows = rows; mock.setSize(cols, rows) }
    write(data: Uint8Array | string, done?: () => void) {
      if (done) mock.pendingWrites.push(done)
      else mock.render(data, this.cols, this.rows)
    }
    dispose = mock.closeRenderer
    focus = mock.focus
  },
}))

vi.mock('@/views/terminal/terminal-api', () => ({
  openInteractiveTerminal: (dimensions: { cols: number; rows: number }, callbacks: TerminalCallbacks) => {
    mock.connect(dimensions)
    mock.callbacks = callbacks
    return { write: mock.send, resize: mock.resize, close: mock.close }
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  mock.accessUpdated = undefined
  mock.options = undefined
  mock.pendingWrites.length = 0
})

vi.mock('@/components/NoDataPlaceholder.vue', () => ({
  default: {
    props: ['feature', 'placeholderKey'],
    setup: (props: { feature: string; placeholderKey: string }) => () => h('div', { 'data-feature': props.feature }, props.placeholderKey),
  },
}))
vi.mock('@/lib/api/subscription-client', () => ({
  graphqlSubscriptions: { subscribe: (_field: string, fn: () => void) => { mock.accessUpdated = fn; return mock.stopAccess } },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, slots: { code?: number } = {}) => key === 'terminal.exit' ? String(slots.code) : key }),
}))

it('opens the terminal, forwards interactive keys and resize, and closes it on unmount', async () => {
  let resizeSurface!: () => void
  let surface!: { clientWidth: number; clientHeight: number }
  const disconnectObserver = vi.fn()
  vi.stubGlobal('getComputedStyle', () => ({ backgroundColor: '#fff', color: '#000' }))
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resizeSurface = callback }
    observe(element: typeof surface) { surface = element }
    disconnect = disconnectObserver
  })
  const view = renderView(clientTemplate(TerminalView, 'src/views/terminal/TerminalView.vue'), {}, {}, node => {
    if (node.tag === 'div') Object.assign(node, { clientWidth: 640, clientHeight: 384 })
  })
  try {
    await flush()
    expect(mock.connect).toHaveBeenCalledExactlyOnceWith({ cols: 80, rows: 24 })
    expect(content(view.root)).toContain('terminal.connecting')
    mock.typeText!('not connected')
    expect(mock.send).not.toHaveBeenCalled()

    mock.callbacks!.opened({ cols: 80, rows: 24 })
    mock.callbacks!.replayed()
    await flush()
    mock.pendingWrites.shift()!()
    await flush()
    mock.typeText!('\x03\t')
    mock.typeBinary!('\xff')
    expect(mock.send.mock.calls).toEqual([[Uint8Array.of(3, 9)], [Uint8Array.of(255)]])
    expect(mock.focus).toHaveBeenCalledOnce()

    const bytes = Uint8Array.of(0x1b, 0x5b, 0x41)
    mock.callbacks!.output(bytes)
    await flush()
    expect(mock.render).toHaveBeenCalledExactlyOnceWith(bytes, 80, 24)

    surface.clientWidth = 800
    resizeSurface()
    expect(mock.resize.mock.calls).toEqual([[{ cols: 80, rows: 24 }], [{ cols: 100, rows: 24 }]])
    mock.callbacks!.ended({ type: 'exited', code: 7 })
    await flush()
    expect(content(view.root)).toContain('7')
    expect(nodes(view.root).find(node => node.props.class === 'terminal-surface')?.props.hidden).toBe(false)
    mock.typeText!('after close')
    expect(mock.send).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
  expect(mock.close).toHaveBeenCalledOnce()
  expect(mock.closeRenderer).toHaveBeenCalledOnce()
  expect(disconnectObserver).toHaveBeenCalledOnce()
})


it('keeps the startup error above a hidden terminal surface', async () => {
  vi.stubGlobal('getComputedStyle', () => ({ backgroundColor: '#fff', color: '#000' }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const view = renderView(clientTemplate(TerminalView, 'src/views/terminal/TerminalView.vue'))
  try {
    mock.callbacks!.ended({ type: 'disconnected' })
    await flush()
    const section = nodes(view.root).find(node => node.props.class === 'terminal')!
    expect(section.children.map(node => node.props.class)).toEqual(['terminal-status help-text', 'terminal-surface'])
    expect(content(section.children[0]!)).toBe('terminal.start_failed')
    expect(section.children[1]!.props.hidden).toBe(true)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('replays output at its recorded size before requesting a live viewport resize', async () => {
  let resizeSurface!: () => void
  vi.stubGlobal('getComputedStyle', () => ({ backgroundColor: '#fff', color: '#000' }))
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resizeSurface = callback }
    observe() {}
    disconnect() {}
  })
  const view = renderView(clientTemplate(TerminalView, 'src/views/terminal/TerminalView.vue'), {}, {}, node => {
    if (node.tag === 'div') Object.assign(node, { clientWidth: 640, clientHeight: 384 })
  })
  try {
    const encode = (text: string) => new TextEncoder().encode(text)
    const prompt = 'Pixel 9:/ $ '
    const redraw = (cols: number) => encode('\r' + prompt + ' '.repeat(cols - prompt.length - 1) + '\b'.repeat(cols - prompt.length - 1))
    mock.callbacks!.opened({ cols: 96, rows: 32 })
    mock.callbacks!.output(encode(prompt))
    for (const cols of [112, 124, 136]) {
      mock.callbacks!.resized({ cols, rows: 32 })
      mock.callbacks!.output(redraw(cols))
    }
    mock.callbacks!.replayed()
    resizeSurface()
    await flush()
    expect(mock.render.mock.calls).toEqual([[encode(prompt), 96, 32]])
    expect(mock.setSize.mock.calls).toEqual([[96, 32]])
    expect(mock.resize).not.toHaveBeenCalled()
    expect(mock.options?.disableStdin).toBe(true)

    for (const cols of [112, 124, 136]) {
      mock.pendingWrites.shift()!()
      await flush()
      expect(mock.setSize).toHaveBeenLastCalledWith(cols, 32)
      expect(mock.render).toHaveBeenLastCalledWith(redraw(cols), cols, 32)
      expect(mock.resize).not.toHaveBeenCalled()
    }
    mock.pendingWrites.shift()!()
    await flush()
    expect(mock.resize).toHaveBeenCalledExactlyOnceWith({ cols: 80, rows: 24 })
    expect(mock.setSize).toHaveBeenLastCalledWith(136, 32)
    expect(mock.options?.disableStdin).toBe(false)

    mock.callbacks!.resized({ cols: 80, rows: 24 })
    await flush()
    mock.pendingWrites.shift()!()
    await flush()
    expect(mock.setSize).toHaveBeenLastCalledWith(80, 24)
    expect(mock.resize).toHaveBeenCalledOnce()

    mock.callbacks!.ended({ type: 'disconnected' })
    await flush()
    expect(content(view.root)).toContain('terminal.disconnected')
    expect(nodes(view.root).find(node => node.props.class === 'terminal-surface')?.props.hidden).toBe(false)
    expect(mock.closeRenderer).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('keeps selected text legible in both themes without reconnecting', async () => {
  const getStyle = vi.fn(() => ({ backgroundColor: 'rgb(240, 242, 248)', color: 'rgb(25, 28, 32)' }))
  vi.stubGlobal('getComputedStyle', getStyle)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const view = renderView(clientTemplate(TerminalView, 'src/views/terminal/TerminalView.vue'), {}, {})
  try {
    await flush()
    expect(mock.options?.theme).toEqual({
      background: 'rgb(240, 242, 248)',
      foreground: 'rgb(25, 28, 32)',
      cursor: 'rgb(25, 28, 32)',
      cursorAccent: 'rgb(240, 242, 248)',
      selectionBackground: 'rgb(25, 28, 32)',
      selectionForeground: 'rgb(240, 242, 248)',
    })
    getStyle.mockReturnValue({ backgroundColor: 'rgb(28, 31, 37)', color: 'rgb(223, 227, 235)' })
    emitter.emit('color_mode_changed')
    expect(mock.options?.theme).toEqual({
      background: 'rgb(28, 31, 37)',
      foreground: 'rgb(223, 227, 235)',
      cursor: 'rgb(223, 227, 235)',
      cursorAccent: 'rgb(28, 31, 37)',
      selectionBackground: 'rgb(223, 227, 235)',
      selectionForeground: 'rgb(28, 31, 37)',
    })
    expect(mock.connect).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
  emitter.emit('color_mode_changed')
  expect(getStyle).toHaveBeenCalledTimes(2)
})

it('hides the terminal on permission denial and retries after the existing access update', async () => {
  vi.stubGlobal('getComputedStyle', () => ({ backgroundColor: '#fff', color: '#000' }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const view = renderView(clientTemplate(TerminalView, 'src/views/terminal/TerminalView.vue'), {}, {}, node => {
    if (node.tag === 'div') Object.assign(node, { clientWidth: 640, clientHeight: 384 })
  })
  const terminal = () => nodes(view.root).find(node => node.tag === 'section')!
  try {
    mock.callbacks!.ended({ type: 'denied' })
    await flush()
    expect(terminal().style.display).toBe('none')
    expect(nodes(view.root).find(node => node.props['data-feature'] === 'ADB')?.text).toBe('NO_PERMISSION')
    expect(mock.closeRenderer).toHaveBeenCalledOnce()
    mock.accessUpdated!()
    expect(mock.connect).toHaveBeenCalledTimes(2)
    expect(terminal().style.display).toBe('none')
    mock.callbacks!.opened({ cols: 80, rows: 24 })
    await flush()
    expect(terminal().style.display).not.toBe('none')
    expect(content(view.root)).not.toContain('NO_PERMISSION')
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
  expect(mock.stopAccess).toHaveBeenCalledOnce()
})
