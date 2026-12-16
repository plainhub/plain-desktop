import { BrowserSocket } from '@/lib/api/browser-socket'
import { openNativeSocket, type NativeSocketConnection } from '@/lib/api/native-socket'
import { getCurrentAuthToken } from '@/lib/device/current'

interface ScreenMirrorCallbacks {
  onConnected(): void
  onDisconnected(): void
  onVideo(data: Uint8Array): void
  onAudio(data: Uint8Array): void
}

export class ScreenMirrorSocket {
  private heartbeat?: ReturnType<typeof setInterval>
  private socket: BrowserSocket | null = null
  private native: NativeSocketConnection | null = null

  constructor(private callbacks: ScreenMirrorCallbacks) {}

  get connection() { return this.native }

  connect(cameraId?: string) {
    if (this.socket || this.native) return
    if (__IS_TAURI__) {
      const native = openNativeSocket(cameraId ? 'CAMERA' : 'SCREEN', {
        opened: () => { if (this.native === native) this.callbacks.onConnected() },
        message: (kind, payload) => {
          if (this.native !== native) return
          try {
            if (kind === 'video') this.callbacks.onVideo(payload)
            else this.callbacks.onAudio(payload)
          } catch (error) { console.error(error) }
        },
        dropped: error => {
          if (this.native !== native) return
          console.error(error)
          this.native = null
          this.callbacks.onDisconnected()
        },
      }, cameraId)
      this.native = native
      return
    }
    const token = getCurrentAuthToken()
    if (!token) {
      this.callbacks.onDisconnected()
      return
    }
    try {
      const disconnected = () => {
        this.disconnect()
        this.callbacks.onDisconnected()
      }
      if (cameraId) {
        this.socket = new BrowserSocket('/hardware', token, {
          session: cameraId,
          connected: () => {
            this.heartbeat = setInterval(() => this.socket?.send(new Uint8Array()), 5000)
            this.callbacks.onConnected()
          },
          disconnected,
          video: data => this.callbacks.onVideo(data),
        })
        return
      }
      this.socket = new BrowserSocket('/screen', token, {
        connected: () => this.callbacks.onConnected(),
        disconnected,
        events: {
          SCREEN_MIRROR_VIDEO: data => this.callbacks.onVideo(data),
          SCREEN_MIRROR_AUDIO: data => this.callbacks.onAudio(data),
        },
      })
    } catch (error) {
      console.error(error)
      this.callbacks.onDisconnected()
    }
  }

  sendBytes(payload: Uint8Array): boolean {
    if (this.native) return this.native.send(payload)
    return this.socket?.send(payload) ?? false
  }

  sendJson(payload: unknown): boolean {
    return this.sendBytes(new TextEncoder().encode(JSON.stringify(payload)))
  }

  disconnect() {
    clearInterval(this.heartbeat)
    this.native?.close()
    this.native = null
    const socket = this.socket
    this.socket = null
    socket?.close()
  }
}
