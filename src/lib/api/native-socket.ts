import { NativeErrorCode } from '@/lib/api/native-error-code'
import { invoke, onNativeReload } from '@/lib/api/native-invoke'
import { isLocalMode } from '@/lib/device/local-mode'
import { getRemoteClientId } from '@/lib/device/client-id'
import { nativeViewScope, type NativeTarget } from './native-client'

export type NativeSocketKind = 'SCREEN' | 'IMAGE_EDITOR' | 'CAMERA'
type SocketEvent = 'video' | 'audio' | 'imageEditorReady' | 'imageEditorUpdate'
const EVENTS: Record<number, SocketEvent> = { 1: 'video', 2: 'audio', 3: 'imageEditorReady', 4: 'imageEditorUpdate' }
export interface NativeSocketConnection {
  send(payload: Uint8Array): boolean
  surface(version: number, command: object, events?: unknown): Promise<void>
  close(): void
}
interface SocketCallbacks { opened?(): void; message(kind: SocketEvent, payload: Uint8Array): void; dropped(error: unknown): void }
const MAX_FRAME_BYTES = 16 * 1024 * 1024
const SCREEN_BATCH = 5
const MAX_BATCH_BYTES = MAX_FRAME_BYTES + 256 * 1024 + 8

function readScreenBatch(frame: Uint8Array): Uint8Array[] {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength)
  const events: Uint8Array[] = []
  let offset = 1
  while (offset < frame.length) {
    if (events.length === 8 || offset + 4 > frame.length) throw new Error('Invalid screen batch')
    const length = view.getUint32(offset)
    offset += 4
    if (!length || length > MAX_FRAME_BYTES || offset + length > frame.length || (frame[offset] !== 1 && frame[offset] !== 2)) throw new Error('Invalid screen batch event')
    events.push(frame.subarray(offset, offset + length))
    offset += length
  }
  if (events.length < 2) throw new Error('Incomplete screen batch')
  return events
}

const MAX_CONTROL_BYTES = 65536 - 48
const MAX_QUEUED_WRITES = 8

// Pack only unsent moves. Down, up, cancel and navigation remain ordering boundaries.
function canBatchMoves(a: Uint8Array, b: Uint8Array) {
  if (a[0] !== 0x54 || b[0] !== 0x54 || a[2] !== b[2] || a[3] !== b[3] || a[1] + b[1] > 32) return false
  for (const bytes of [a, b]) {
    if (!bytes[1] || bytes.length !== 4 + 8 * bytes[1]) return false
    for (let i = 4; i < bytes.length; i += 8) if (bytes[i] !== 1) return false
  }
  return true
}

export function openNativeSocket(kind: NativeSocketKind, callbacks: SocketCallbacks, cameraId?: string): NativeSocketConnection {
  const target: NativeTarget = isLocalMode() ? { kind: 'LOCAL' } : { kind: 'PEER', peerId: getRemoteClientId() }
  let active = true
  let ready = false
  let handle: string | undefined
  let scope: string | undefined
  const writes: Uint8Array[] = []
  let sending = false

  async function sendQueued() {
    sending = true
    try {
      while (active && writes.length) {
        const bytes = writes.shift()!
        await invoke<void>('native_socket_send', bytes, { headers: { 'x-plain-native-scope': scope!, 'x-plain-socket-handle': handle! } })
      }
    } catch (error) {
      fail(error)
    } finally {
      sending = false
    }
  }
  const connection: NativeSocketConnection = {
    async surface(version, command, events) {
      if (!active || !ready || kind === 'IMAGE_EDITOR') throw new Error('Inactive screen session')
      await invoke<void>('native_mirror_surface', { scope, handle, version, command, events })
    },
    send(payload) {
      if (!active || !ready || kind !== 'SCREEN') return false
      const last = writes.at(-1)
      if (last && canBatchMoves(last, payload)) {
        const merged = new Uint8Array(last.length + payload.length - 4)
        merged.set(last)
        merged.set(payload.subarray(4), last.length)
        merged[1] = last[1] + payload[1]
        writes[writes.length - 1] = merged
        return true
      }
      if (!payload.length || payload.length > MAX_CONTROL_BYTES || writes.length + Number(sending) >= MAX_QUEUED_WRITES) {
        fail(new Error('Native socket command backpressure'))
        return false
      }
      writes.push(payload.slice())
      if (!sending) void sendQueued()
      return true
    },
    close() {
      if (!active) return
      stopReload()
      active = false
      ready = false
      writes.length = 0
      if (handle !== undefined) void invoke('native_socket_close', { scope, handle }).catch(console.error)
    },
  }
  const stopReload = onNativeReload(connection.close)
  function fail(error: unknown) {
    if (!active) return
    connection.close()
    callbacks.dropped(error)
  }
  void (async () => {
    if (target.kind === 'PEER' && !target.peerId) throw new Error(NativeErrorCode.NativePeerIdMissing)
    scope = await nativeViewScope()
    if (!active) return
    handle = await invoke<string>('native_socket_open', { scope, target, kind, ...(cameraId && { cameraId }) })
    if (!active) { await invoke('native_socket_close', { scope, handle }); return }
    while (active) {
      const buffer = await invoke<ArrayBuffer>('native_socket_read', { scope, handle })
      if (!active) return
      if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength || buffer.byteLength > MAX_BATCH_BYTES) throw new Error('Invalid native socket frame')
      const frame = new Uint8Array(buffer)
      if (!ready) {
        if (frame.length !== 1 || frame[0] !== 0) throw new Error('Invalid native socket readiness')
        ready = true
        callbacks.opened?.()
      } else if (kind !== 'IMAGE_EDITOR' && frame[0] === SCREEN_BATCH) {
        for (const event of readScreenBatch(frame)) {
          if (!active) return
          callbacks.message(EVENTS[event[0]!]!, event.subarray(1))
        }
      } else {
        if (frame.length > MAX_FRAME_BYTES) throw new Error('Oversized native socket frame')
        if (!(kind !== 'IMAGE_EDITOR' ? frame[0] === 1 || frame[0] === 2 : frame[0] === 3 && frame.length === 1 || frame[0] === 4)) throw new Error('Invalid native socket event')
        callbacks.message(EVENTS[frame[0]!]!, frame.subarray(1))
      }
    }
  })().catch(fail)
  return connection
}
