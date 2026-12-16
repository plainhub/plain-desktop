import { MirrorGLRenderer } from './mirror-gl-renderer'
import type { VideoPacket as VideoFramePacket } from './video-packet'

const IDR_RETRY_MS = 400
const MAX_DECODE_QUEUE = 6

export class ScreenMirrorVideoPipeline {
  private decoder: VideoDecoder | null = null
  private renderer = new MirrorGLRenderer()
  private config: Uint8Array | null = null
  private onRequestKeyFrame: (() => void) | null = null
  private onFirstFrameRendered: (() => void) | null = null
  private lastFrameId: number | null = null
  private waitingForIdr = false
  private nextIdrRequest = 0
  private firstFrameRendered = false
  private lastRenderedPts = -1
  private latestSubmittedPts = -1
  private pending: VideoFrame | null = null
  private drawRequest: number | null = null

  attach(canvas: HTMLCanvasElement) {
    this.renderer.attach(canvas)
  }

  setOnRequestKeyFrame(cb: () => void) {
    this.onRequestKeyFrame = cb
  }

  setOnFirstFrameRendered(cb: () => void) {
    this.onFirstFrameRendered = cb
  }

  requestIdr() {
    const now = performance.now()
    if (this.waitingForIdr && now < this.nextIdrRequest) return
    this.waitingForIdr = true
    this.nextIdrRequest = now + IDR_RETRY_MS
    this.onRequestKeyFrame?.()
  }

  configure(config: Uint8Array) {
    const codec = extractAvc1CodecString(config)
    if (!codec) throw new Error('Invalid screen mirror H.264 configuration')
    this.closeDecoder()
    this.waitingForIdr = false
    this.config = config
    const decoder = new VideoDecoder({
      output: (frame) => {
        if (decoder !== this.decoder) {
          frame.close()
          return
        }
        this.renderFrame(frame)
      },
      error: (e) => {
        if (decoder === this.decoder) this.decoderFailed(e)
      },
    })
    this.decoder = decoder
    decoder.configure({
      codec,
      optimizeForLatency: true,
      hardwareAcceleration: 'prefer-hardware',
    })
  }

  private decoderFailed(error: unknown) {
    console.error('[MirrorCodec] decoder failed', error)
    this.closeDecoder()
    this.requestIdr()
  }

  decode(packet: VideoFramePacket) {
    if (!this.config) return
    if (!packet.isKeyFrame) {
      // A skipped delta can be a reference for every subsequent frame.
      const gap = this.lastFrameId !== null && packet.frameId !== ((this.lastFrameId + 1) >>> 0)
      if (this.waitingForIdr || gap || !this.decoder || this.decoder.decodeQueueSize >= MAX_DECODE_QUEUE) {
        this.requestIdr()
        return
      }
    }
    try {
      if (!this.decoder || this.decoder.state !== 'configured') this.configure(this.config)
      let data = packet.data
      if (packet.isKeyFrame) {
        if (this.lastFrameId === null) {
          data = new Uint8Array(this.config.length + packet.data.length)
          data.set(this.config)
          data.set(packet.data, this.config.length)
        }
        this.waitingForIdr = false
        this.lastRenderedPts = -1
      }
      this.decoder!.decode(new EncodedVideoChunk({
        type: packet.isKeyFrame ? 'key' : 'delta',
        timestamp: packet.timestamp,
        data,
      }))
      this.latestSubmittedPts = packet.timestamp
      this.lastFrameId = packet.frameId
    } catch (e) {
      this.decoderFailed(e)
    }
  }

  private closeDecoder() {
    this.cancelDraw()
    const decoder = this.decoder
    this.decoder = null
    if (decoder && decoder.state !== 'closed') decoder.close()
    this.lastFrameId = null
    this.latestSubmittedPts = -1
    this.lastRenderedPts = -1
  }

  close() {
    this.closeDecoder()
    this.renderer.close()
    this.config = null
    this.waitingForIdr = false
    this.firstFrameRendered = false
  }

  private cancelDraw() {
    if (this.drawRequest !== null) cancelAnimationFrame(this.drawRequest)
    this.drawRequest = null
    this.pending?.close()
    this.pending = null
  }

  private renderFrame(frame: VideoFrame) {
    if (frame.timestamp < this.lastRenderedPts) {
      frame.close()
      return
    }
    // Draw the newest frame immediately. Only a superseded frame waits for a paint deadline.
    if (frame.timestamp < this.latestSubmittedPts) {
      this.pending?.close()
      this.pending = frame
      this.drawRequest ??= requestAnimationFrame(() => {
        this.drawRequest = null
        const next = this.pending
        this.pending = null
        if (next) this.draw(next)
      })
      return
    }
    this.cancelDraw()
    this.draw(frame)
  }

  private draw(frame: VideoFrame) {
    this.lastRenderedPts = frame.timestamp
    this.renderer.renderFrame(frame)
    if (!this.firstFrameRendered) {
      this.firstFrameRendered = true
      this.onFirstFrameRendered?.()
    }
  }
}

/**
 * Locate every NAL unit in an Annex-B H.264 buffer. Returns the slice
 * `[start, end)` of the NAL bytes (excluding the start code) and the NAL
 * type (lower 5 bits of the header byte).
 */
function findAnnexBNals(u: Uint8Array): Array<{ start: number, end: number, type: number }> {
  const out: Array<{ start: number, end: number, type: number }> = []
  let off = 0
  while (off < u.length) {
    const nalStart = skipAnnexBStartCode(u, off)
    if (nalStart < 0 || nalStart >= u.length) break
    // Find next start code. Accept either 3- or 4-byte form mid-stream.
    let next = nalStart + 1
    while (next + 3 <= u.length) {
      if (u[next] === 0 && u[next + 1] === 0
        && (u[next + 2] === 1 || (u[next + 2] === 0 && next + 3 < u.length && u[next + 3] === 1))) {
        break
      }
      next++
    }
    // If the loop fell through without a `break`, fewer than 3 bytes remain
    // after `next` and the NAL runs to the end of the buffer.
    if (next + 3 > u.length) next = u.length
    out.push({ start: nalStart, end: next, type: u[nalStart] & 0x1f })
    off = next
  }
  return out
}

/**
 * Walk past an Annex-B start code (3- or 4-byte variant) and return the index
 * of the first NAL byte. Returns -1 if no start code is found.
 */
function skipAnnexBStartCode(u: Uint8Array, off: number): number {
  if (off + 4 <= u.length
    && u[off] === 0 && u[off + 1] === 0 && u[off + 2] === 0 && u[off + 3] === 1) {
    return off + 4
  }
  if (off + 3 <= u.length
    && u[off] === 0 && u[off + 1] === 0 && u[off + 2] === 1) {
    return off + 3
  }
  return -1
}

/**
 * Detect whether an H.264 chunk is an IDR (keyframe). Two framing modes
 * arrive at this function:
 *
 *   - Annex-B (start-code delimited): legacy path and unit tests. Walks
 *     every NAL — SEI/AUD may precede the slice header in the same chunk,
 *     so a single NAL scan would miss an IDR that lives behind them.
 *   - AVCC (4-byte big-endian length + NAL): what the MediaCodec encoder
 *     actually emits. Each chunk is a single NAL, so just check the
 *     NAL header at offset 4.
 *
 * The two formats are unambiguous on the wire: Annex-B always starts with
 * `00 00 00 01` (or the 3-byte variant), and a real AVCC length prefix is
 * > 1 for any meaningful NAL — so we use the start-code sniff to dispatch.
 *
 * NAL type lives in the lower 5 bits of the NAL header byte; type 5 = IDR.
 */
export function isKeyframeNalu(nalu: Uint8Array): boolean {
  const u = nalu
  if (u.length < 5) return false
  // Annex-B: walk all NALs (SEI/AUD may precede the IDR slice).
  if (skipAnnexBStartCode(u, 0) >= 0) {
    return findAnnexBNals(u).some(n => n.type === 5)
  }
  // AVCC: 4-byte big-endian length, then NAL header. Reject pathological
  // lengths so we don't misread an arbitrary payload as AVCC.
  const len = ((u[0] << 24) >>> 0) | (u[1] << 16) | (u[2] << 8) | u[3]
  if (len <= 1 || len > u.length - 4) return false
  return (u[4] & 0x1f) === 5
}

/**
 * Extract `avc1.PPCCLL` from the first SPS NAL in an Annex-B config blob.
 * Returns null if no SPS (NAL type 7) can be located.
 */
export function extractAvc1CodecString(u: Uint8Array): string | null {
  for (const n of findAnnexBNals(u)) {
    if (n.type === 7 && n.end - n.start >= 4) {
      const profile = u[n.start + 1].toString(16).padStart(2, '0')
      const compat = u[n.start + 2].toString(16).padStart(2, '0')
      const level = u[n.start + 3].toString(16).padStart(2, '0')
      return `avc1.${profile}${compat}${level}`
    }
  }
  return null
}
