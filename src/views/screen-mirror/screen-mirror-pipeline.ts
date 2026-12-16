import { ref, type Ref, onScopeDispose } from 'vue'
import { ScreenMirrorVideoPipeline } from '@/lib/mirror-codec-video'
import { ScreenMirrorAudioPipeline } from '@/lib/mirror-codec-audio'
import { isVideoDecodeSupported, isAudioDecodeSupported, webCodecsMissing } from '@/lib/mirror-codec-support'
import { gqlFetch } from '@/lib/api/gql-client'
import { screenMirrorVideoCodecGQL, requestScreenMirrorKeyFrameGQL } from '@/lib/api/query'
import { base64ToArrayBuffer } from '@/lib/strutil'
import type { NativeSocketConnection } from '@/lib/api/native-socket'
import type { NativeMirrorSurface } from './native-mirror-surface'
import { parseVideoPacket, type VideoPacket } from '@/lib/video-packet'

export interface ScreenMirrorVideoCodec {
  annexB: string
  keyFrame?: string
}

// Both paths use the same codec configuration and transport. Native desktop
// playback consumes video inside the scoped socket reader. Browser playback,
// capture and fallback use the existing WebCodecs renderer.
export function useScreenMirrorPipeline(
  canvasRef: Ref<HTMLCanvasElement | undefined>,
  audioRef: Ref<HTMLAudioElement | undefined>,
  onFirstFrame: () => void,
  onDisconnected: () => void,
  onScreenMirrorOff: () => void,
  requestVideoKey?: () => Promise<unknown>,
) {
  const video = new ScreenMirrorVideoPipeline()
  const audio = new ScreenMirrorAudioPipeline()
  const supported = ref(isVideoDecodeSupported())
  const audioSupported = ref(isAudioDecodeSupported())
  const paused = ref(false)
  let connected = false
  let generation = 0
  // Cached codec config so the video decoder can be re-created on error
  // without a round-trip back to GraphQL. The encoder emits an IDR on demand
  // (via requestScreenMirrorKeyFrame mutation), so once we mark the decoder
  // broken we drop P-frames until the next IDR arrives and re-configure with
  // the same SPS/PPS.
  let cachedConfig: Uint8Array | null = null
  let decoderNeedsReset = false
  let native: NativeMirrorSurface | null = null
  let preparingCanvas = false
  let pendingCapture: (() => void) | null = null
  let captureTimeout: ReturnType<typeof setTimeout>
  let returnSurface: NativeMirrorSurface | null = null
  let muted = true
  let resumeOnPlay = false

  onScopeDispose(cleanup)

  function b64ToBytes(b64: string): Uint8Array {
    return new Uint8Array(base64ToArrayBuffer(b64))
  }

  function prepareCanvas(canvas: HTMLCanvasElement, config: Uint8Array) {
    video.attach(canvas)
    video.configure(config)
    video.setOnError(() => { decoderNeedsReset = true })
    video.setOnRequestKeyFrame(requestKeyFrame)
    video.setOnFirstFrameRendered(() => {
      onFirstFrame()
      const capture = pendingCapture
      pendingCapture = null
      clearTimeout(captureTimeout)
      capture?.()
    })
    video.requestIdr()
  }

  async function useCanvas(capture?: () => void, cancel?: () => void) {
    if (!native || preparingCanvas) return
    if (capture && !isVideoDecodeSupported()) return onDisconnected()
    const old = native
    resumeOnPlay = false
    const current = generation
    preparingCanvas = true
    native = null
    try {
      await old.close()
      if (generation !== current || !connected) return
      if (!isVideoDecodeSupported() || !canvasRef.value || !cachedConfig) {
        onDisconnected()
        return
      }
      if (capture) {
        returnSurface = old
        pendingCapture = capture
        captureTimeout = setTimeout(() => {
          pendingCapture = null
          cancel?.()
          resumeNative()
        }, 3000)
      }
      prepareCanvas(canvasRef.value, cachedConfig)
      preparingCanvas = false
      await requestKeyFrame()
    } catch (e) {
      if (generation === current) onDisconnected()
    }
  }

  function withCanvas(capture: () => void, cancel?: () => void) {
    if (preparingCanvas || pendingCapture) return cancel?.()
    if (!native) capture()
    else void useCanvas(capture, cancel)
  }

  function resumeNative() {
    if (!connected || !returnSurface || !cachedConfig) return
    if (paused.value) {
      resumeOnPlay = true
      return
    }
    resumeOnPlay = false
    const target = returnSurface
    returnSurface = null
    video.close()
    native = target
    startNative(target, cachedConfig)
  }

  function startNative(target: NativeMirrorSurface, config: Uint8Array) {
    void target.start(config).then(() => {
      if (native !== target || config !== cachedConfig) return
      target.playback(paused.value, audio.isEnabled() && !muted)
      void requestKeyFrame()
    }).catch(() => {
      if (native === target && config === cachedConfig) void useCanvas()
    })
  }

  async function connect(connection?: NativeSocketConnection | null, initialConfig?: Uint8Array) {
    cleanup()
    const current = generation
    // Video-only gate: on WebKit < 26 (e.g. macOS 15 WKWebView) AudioDecoder
    // doesn't exist, but VideoDecoder does — audio absence must not block video.
    if (!connection && !isVideoDecodeSupported()) {
      console.error(`[MirrorPipeline] WebCodecs video not supported, missing: ${webCodecsMissing().join(', ')}`)
      onDisconnected()
      return
    }
    const canvas = canvasRef.value
    const audioEl = audioRef.value
    if (!canvas) {
      console.error('[MirrorPipeline] canvas not ready')
      onDisconnected()
      return
    }
    if (audioEl) audio.attach(audioEl)
    // Pull the codec config proactively; if the phone isn't mirroring, the
    // GraphQL field returns null and we abort.
    try {
      let config = initialConfig
      if (!config) {
        const r = await gqlFetch(screenMirrorVideoCodecGQL, {})
        if (current !== generation) return
        const annexB = r?.data?.screenMirrorVideoCodec?.annexB
        if (!annexB) return onScreenMirrorOff()
        config = b64ToBytes(annexB)
      }
      cachedConfig = config
      decoderNeedsReset = false
      if (connection && __IS_TAURI__) {
        try {
          const { NativeMirrorSurface } = await import('./native-mirror-surface')
          if (current !== generation) return
          native = new NativeMirrorSurface(connection, canvas, () => {
            supported.value = true
            onFirstFrame()
          }, requestKeyFrame, () => { void useCanvas() })
        } catch {
          if (current !== generation) return
        }
      }
      if (!native) prepareCanvas(canvas, config)
      // Audio must never block video: a decoder recreate loop or an engine
      // without Opus AudioDecoder support would otherwise leave `connected`
      // false and silently drop every video packet.
      try {
        if (audioEl) audio.prepare()
      } catch (e) {
        console.error('[MirrorPipeline] audio prepare failed, continuing video-only', e)
      }
      connected = true
      if (native) startNative(native, config)
      else if (!initialConfig) await requestKeyFrame()
    } catch (e) {
      if (current !== generation) return
      console.error('[MirrorPipeline] failed to fetch screenMirrorVideoCodec', e)
      onDisconnected()
    }
  }

  function handleVideo(rawData: Uint8Array) {
    if (!connected || native || preparingCanvas || (paused.value && !pendingCapture)) return
    const packet = parseVideoPacket(rawData)
    if (!packet || packet.isAudio) return
    // If the decoder errored, drop everything until the next IDR, then
    // re-configure with the cached config (creates a fresh VideoDecoder in
    // 'configured' state — see mirror-codec.configure) before decoding the IDR.
    if (decoderNeedsReset) {
      if (!packet.isKeyFrame || !cachedConfig) return
      decoderNeedsReset = false
      video.configure(cachedConfig)
      console.log('[MirrorPipeline] decoder reset on IDR')
    }
    video.setRotation((rawData[1] >> 3) & 3)
    video.decode(packet)
  }

  function handleAudio(rawData: Uint8Array) {
    if (!connected || paused.value) return
    const packet = parseVideoPacket(rawData)
    if (!packet || !packet.isAudio) return
    audio.decode(packet.data, packet.timestamp)
  }

  const togglePlay = () => {
    paused.value = !paused.value
    if (!paused.value && resumeOnPlay) {
      resumeOnPlay = false
      if (native && cachedConfig) startNative(native, cachedConfig)
      else resumeNative()
      return
    }
    native?.playback(paused.value, audio.isEnabled() && !muted)
  }

  const enableAudio = () => audio.enable()
  const isAudioEnabled = () => audio.isEnabled()
  const setAudioMuted = (m: boolean) => {
    muted = m
    audio.setMuted(m)
    native?.playback(paused.value, audio.isEnabled() && !muted)
  }

  function handleConfig(codec: ScreenMirrorVideoCodec | null) {
    // Android embeds the new Annex-B SPS+PPS in the event payload, so we
    // can reconfigure the decoder directly without a GraphQL round-trip.
    // Canvas sizing is implicit in renderFrame (frame.displayWidth/Height),
    // so the web side doesn't need to know width/height/rotation.
    if ((!supported.value && !native) || !connected) return
    if (!codec?.annexB) return
    const newConfig = b64ToBytes(codec.annexB)
    // Skip if the config is byte-identical to what the decoder already has —
    // configure() with the same bytes is a no-op but still resets the
    // decoder and costs an IDR to recover.
    const sameAsCached = cachedConfig && cachedConfig.byteLength === newConfig.byteLength && cachedConfig.every((b, i) => b === newConfig[i])
    if (sameAsCached) return
    cachedConfig = newConfig
    decoderNeedsReset = false
    if (native) {
      // Leave the paused frame on screen until the new decoder is needed.
      if (paused.value) resumeOnPlay = true
      else startNative(native, newConfig)
      return
    }
    if (preparingCanvas || resumeOnPlay) return
    video.configure(newConfig)
    if (codec.keyFrame) {
      video.decode(makeSyntheticKeyFrame(b64ToBytes(codec.keyFrame)))
    }
    // Drop any residual P-frames from the old encoder (still in the WebSocket
    // pipeline) until a fresh IDR arrives — they reference the old SPS/PPS and
    // will produce artifacts. Then request a clean IDR that is guaranteed to
    // have the post-resize dimensions.
    video.requestIdr()
    requestKeyFrame()
    console.log(`[MirrorPipeline] reconfigured decoder on config event ${newConfig.byteLength}B${codec.keyFrame ? ` + keyFrame ${codec.keyFrame.length}B` : ''}`)
  }

  async function requestKeyFrame() {
    try {
      if (requestVideoKey) await requestVideoKey()
      else await gqlFetch(requestScreenMirrorKeyFrameGQL, {})
    } catch (e) {
      console.error('[MirrorPipeline] requestKeyFrame failed', e)
    }
  }

  function cleanup() {
    generation++
    if (native) void native.close().catch(() => {})
    native = null
    returnSurface = null
    resumeOnPlay = false
    paused.value = false
    pendingCapture = null
    preparingCanvas = false
    cachedConfig = null
    clearTimeout(captureTimeout)
    video.close()
    audio.close()
    connected = false
  }

  return {
    supported,
    audioSupported,
    paused,
    connect,
    handleVideo,
    handleAudio,
    handleConfig,
    withCanvas,
    resumeNative,
    cleanup,
    togglePlay,
    enableAudio,
    isAudioEnabled,
    setAudioMuted,
  }
}

/**
 * Build a synthetic VideoPacket for a keyframe pulled via GraphQL (not wrapped
 * in the VideoPacket protocol since it travels over HTTP, not WebSocket).
 * frameId=0 and timestamp=0 are safe because the video pipeline's loss
 * detection only fires when lastFrameId > 0, and keyframes bypass the
 * timestamp scheduler.
 */
function makeSyntheticKeyFrame(data: Uint8Array): VideoPacket {
  return {
    frameId: 0,
    timestamp: 0,
    isKeyFrame: true,
    isConfig: false,
    isAudio: false,
    data,
  }
}

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    window.location.reload()
  })
}
