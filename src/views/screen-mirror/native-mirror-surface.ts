import { Channel } from '@tauri-apps/api/core'
import type { NativeSocketConnection } from '@/lib/api/native-socket'

type Signal = { type: 'ready', width: number, height: number } | { type: 'keyframe' | 'fallback' }
type Rect = { x: number, y: number, width: number, height: number }

const coverSelector = '.v-modal-backdrop, [role="dialog"], [role="menu"], dialog[open], .v-dropdown-menu, .v-dropdown-portal, .context-menu'

// The surface is a native sibling of the page contents. Never let it cover a popup
// or bleed outside a clipping ancestor. Normalize against the viewport for DPI changes.
export function visibleRect(canvas: HTMLCanvasElement): Rect | null {
  if (!canvas.isConnected || document.hidden) return null
  const r = canvas.getBoundingClientRect()
  const w = window.innerWidth, h = window.innerHeight
  if (!r.width || !r.height || r.left < -0.5 || r.top < -0.5 || r.right > w + 0.5 || r.bottom > h + 0.5) return null
  for (const cover of document.querySelectorAll(coverSelector)) {
    const b = cover.getBoundingClientRect()
    if (b.width && b.height && b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom) return null
  }
  for (const x of [r.left + 1, r.right - 1, r.left + r.width / 2]) {
    for (const y of [r.top + 1, r.bottom - 1, r.top + r.height / 2]) {
      const element = document.elementFromPoint(x, y)
      if (element !== canvas && !element?.closest('.control-overlay')?.parentElement?.contains(canvas)) return null
    }
  }
  const x = Math.max(0, r.left) / w, y = Math.max(0, r.top) / h
  return { x, y, width: Math.min(1 - x, r.width / w), height: Math.min(1 - y, r.height / h) }
}

export class NativeMirrorSurface {
  private version = 0
  private active = false
  private timer?: ReturnType<typeof setTimeout>
  private resize?: ResizeObserver
  private changes?: MutationObserver
  private lastRect = ''
  private width = 0
  private height = 0
  private scheduled = 0
  private sequence = 0

  constructor(
    private socket: NativeSocketConnection,
    private canvas: HTMLCanvasElement,
    private ready: () => void,
    private requestKey: () => void,
    private fallback: () => void,
  ) {}

  async start(config: Uint8Array) {
    const version = ++this.version
    this.active = true
    this.lastRect = ''
    clearTimeout(this.timer)
    const events = new Channel<Signal>()
    events.onmessage = (signal) => {
      if (!this.active || version !== this.version) return
      if (signal.type === 'keyframe') this.requestKey()
      else if (signal.type === 'fallback') this.fallback()
      else if (signal.type === 'ready') {
        clearTimeout(this.timer)
        this.width = this.canvas.width = signal.width
        this.height = this.canvas.height = signal.height
        this.ready()
        this.observe()
      }
    }
    this.timer = setTimeout(() => { if (this.active && version === this.version) this.fallback() }, 2500)
    await this.socket.surface(version, { type: 'start', config: Array.from(config) }, events)
  }

  playback(paused: boolean, audio: boolean) {
    this.update({ type: 'playback', paused, audio })
  }

  private update(command: object) {
    if (!this.active) return
    const version = this.version
    void this.socket.surface(version, command).catch(() => {
      if (this.active && version === this.version) this.fallback()
    })
  }

  private sync = () => {
    this.scheduled = 0
    if (!this.active) return
    const parent = this.canvas.parentElement
    if (parent && this.width && this.height) {
      const scale = Math.min(parent.clientWidth / this.width, parent.clientHeight / this.height)
      this.canvas.style.width = this.width * scale + 'px'
      this.canvas.style.height = this.height * scale + 'px'
    }
    const rect = visibleRect(this.canvas)
    const key = JSON.stringify([rect, window.innerWidth, window.innerHeight, window.devicePixelRatio])
    if (key === this.lastRect) return
    this.lastRect = key
    this.update({ type: 'layout', sequence: ++this.sequence, rect })
  }

  private schedule = () => {
    if (document.hidden) {
      if (this.lastRect === 'hidden') return
      this.lastRect = 'hidden'
      this.update({ type: 'layout', sequence: ++this.sequence, rect: null })
    } else if (!this.scheduled) this.scheduled = requestAnimationFrame(this.sync)
  }

  private observe() {
    if (!this.resize) {
      this.resize = new ResizeObserver(this.schedule)
      this.resize.observe(this.canvas.parentElement ?? this.canvas)
      this.changes = new MutationObserver(this.schedule)
      // Menus and modals are teleported to body. Skip unrelated DOM churn,
      // including touch indicators and the recording timer.
      this.changes.observe(document.body, { childList: true })
      if (this.canvas.parentElement) this.changes.observe(this.canvas.parentElement, { childList: true })
      window.addEventListener('scroll', this.schedule, true)
      window.addEventListener('resize', this.schedule)
      document.addEventListener('transitionend', this.schedule)
      document.addEventListener('visibilitychange', this.schedule)
    }
    this.schedule()
  }

  async close() {
    this.active = false
    clearTimeout(this.timer)
    cancelAnimationFrame(this.scheduled)
    this.resize?.disconnect()
    this.changes?.disconnect()
    this.changes = undefined
    this.resize = undefined
    this.scheduled = 0
    window.removeEventListener('scroll', this.schedule, true)
    window.removeEventListener('resize', this.schedule)
    document.removeEventListener('transitionend', this.schedule)
    document.removeEventListener('visibilitychange', this.schedule)
    this.canvas.style.removeProperty('width')
    this.canvas.style.removeProperty('height')
    await this.socket.surface(++this.version, { type: 'stop' })
  }
}
