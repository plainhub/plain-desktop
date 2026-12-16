import { debugLog } from '@/lib/log'
import { WebSocketCrypto } from './websocket-crypto'
import { parseWebSocketData } from './sjcl-arraybuffer'
import { getWebSocketBaseUrl } from './api'
import { getDeviceRequestPath } from './device-path'
import { openSocket } from './http'
import { tokenToKey } from './file'
import { getRemoteClientId, getDesktopClientId } from '@/lib/device/client-id'

interface BrowserSocketCallbacks {
  connected?(): void
  disconnected(): void
  events: Record<string, (data: Uint8Array) => void>
}

interface CameraCallbacks extends Omit<BrowserSocketCallbacks, 'events'> {
  session: string
  video(data: Uint8Array): void
}

function notify(callback: () => void) {
  try { callback() } catch (error) { console.error(error) }
}

export class BrowserSocket {
  private socket: WebSocket
  private crypto: WebSocketCrypto | null = null
  private state: 'handshaking' | 'ready' | 'closing' | 'closed' = 'handshaking'
  private deadline: ReturnType<typeof setTimeout>

  constructor(path: '/screen' | '/image_editor', token: string, callbacks: BrowserSocketCallbacks)
  constructor(path: '/hardware', token: string, callbacks: CameraCallbacks)
  constructor(path: string, token: string, callbacks: BrowserSocketCallbacks | CameraCallbacks) {
    let accepted = false
    const key = tokenToKey(token)
    const clientId = getDesktopClientId()
    const url = new URL(getDeviceRequestPath(path), getWebSocketBaseUrl())
    url.searchParams.set('cid', clientId)
    const socket = this.socket = openSocket(url.toString(), getRemoteClientId())
    socket.binaryType = 'arraybuffer'
    this.deadline = setTimeout(() => this.fail('handshake_timeout'), 10000)
    socket.onopen = () => {
      if (this.state !== 'handshaking') return
      try {
        this.crypto = new WebSocketCrypto(clientId, key, path)
        socket.send(this.crypto.registration)
      } catch (error) {
        console.error(error)
        this.fail('invalid_handshake')
      }
    }
    socket.onmessage = (message: MessageEvent) => {
      if (this.state === 'closing' || this.state === 'closed') return
      let deliver: () => void
      try {
        if (!this.crypto || !(message.data instanceof ArrayBuffer)) throw new Error('Invalid WebSocket frame')
        if (this.state === 'handshaking') {
          this.crypto.acknowledge(new Uint8Array(message.data))
          socket.send(this.crypto.encode('session' in callbacks ? new TextEncoder().encode(callbacks.session) : new Uint8Array()))
          this.state = 'ready'
          clearTimeout(this.deadline)
          if ('session' in callbacks) return
          deliver = () => callbacks.connected?.()
        } else if ('session' in callbacks) {
          const payload = this.crypto.decode(new Uint8Array(message.data))
          if (!accepted) {
            if (new TextDecoder().decode(payload) !== 'h264-1280x720-30') throw new Error('Invalid camera format')
            accepted = true
            deliver = () => callbacks.connected?.()
          } else {
            deliver = () => callbacks.video(payload)
          }
        } else {
          const packet = parseWebSocketData(this.crypto.decode(new Uint8Array(message.data)))
          if (!Object.hasOwn(callbacks.events, packet.type)) throw new Error('Invalid WebSocket event')
          deliver = () => callbacks.events[packet.type]!(packet.data)
        }
      } catch (error) {
        console.error(error)
        this.fail('invalid_event')
        return
      }
      notify(deliver)
    }
    socket.onclose = event => {
      if (this.state === 'closed') return
      if (path === '/screen') debugLog('[VideoStream] screen socket closed', event?.code)
      this.state = 'closed'
      this.crypto = null
      clearTimeout(this.deadline)
      notify(() => callbacks.disconnected())
    }
    socket.onerror = () => {
      if (this.state === 'closing' || this.state === 'closed') return
      this.state = 'closing'
      this.crypto = null
      clearTimeout(this.deadline)
      socket.close()
    }
  }

  private fail(reason: string) {
    if (this.state === 'closing' || this.state === 'closed') return
    this.state = 'closing'
    this.crypto = null
    clearTimeout(this.deadline)
    this.socket.close(1008, reason)
  }

  send(payload: Uint8Array): boolean {
    if (this.state !== 'ready' || !this.crypto || this.socket.readyState !== WebSocket.OPEN) return false
    try {
      this.socket.send(this.crypto.encode(payload))
      return true
    } catch (error) {
      console.error(error)
      this.fail('invalid_control')
      return false
    }
  }

  close() {
    if (this.state === 'closed') return
    this.state = 'closed'
    this.crypto = null
    clearTimeout(this.deadline)
    this.socket.close()
  }
}
