import { ref, type Ref, onScopeDispose } from 'vue'
import { ScreenMirrorVideoPipeline } from '@/lib/mirror-codec-video'
import { ScreenMirrorAudioPipeline } from '@/lib/mirror-codec-audio'
import { isVideoDecodeSupported, isAudioDecodeSupported, webCodecsMissing } from '@/lib/mirror-codec-support'
import { gqlFetch } from '@/lib/api/gql-client'
import { screenMirrorVideoCodecGQL, requestScreenMirrorKeyFrameGQL } from '@/lib/api/query'
import { base64ToArrayBuffer } from '@/lib/strutil'
import { parseVideoPacket } from '@/lib/video-packet'

export interface ScreenMirrorVideoCodec {
  annexB: string
}

/**
 * Binary mirror pipeline: CONFIG (Annex-B SPS+PPS) pulled via GraphQL
 * `screenMirrorVideoCodec`; video NAL units decoded by WebCodecs VideoDecoder
 * and drawn to canvas; audio Opus packets decoded into <audio>.
 *
 * All video/audio frames arrive as VideoPacket-wrapped binary WebSocket events
 * (see lib/video-packet.ts). The packet carries frameId (loss detection),
 * timestamp (A/V sync), and flags (keyframe/audio) — the web side no longer
 * generates its own PTS clock.
 */
export function useScreenMirrorPipeline(
  canvasRef: Ref<HTMLCanvasElement | undefined>,
  audioRef: Ref<HTMLAudioElement | undefined>,
  onFirstFrame: () => void,
  onDisconnected: () => void,
  onScreenMirrorOff: () => void
) {
  const video = new ScreenMirrorVideoPipeline()
  const audio = new ScreenMirrorAudioPipeline()
  const supported = ref(isVideoDecodeSupported())
  const audioSupported = ref(isAudioDecodeSupported())
  const paused = ref(false)
  let connected = false
  let generation = 0
  let cachedConfig: Uint8Array | null = null
  video.setOnRequestKeyFrame(requestKeyFrame)
  video.setOnFirstFrameRendered(onFirstFrame)
  onScopeDispose(cleanup)

  function b64ToBytes(b64: string): Uint8Array {
    return new Uint8Array(base64ToArrayBuffer(b64))
  }

  async function connect() {
    cleanup()
    const current = generation
    // Video-only gate: on WebKit < 26 (e.g. macOS 15 WKWebView) AudioDecoder
    // doesn't exist, but VideoDecoder does — audio absence must not block video.
    if (!isVideoDecodeSupported()) {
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
    video.attach(canvas)
    if (audioEl) audio.attach(audioEl)
    // Pull the codec config proactively; if the phone isn't mirroring, the
    // GraphQL field returns null and we abort.
    try {
      const r: any = await gqlFetch(screenMirrorVideoCodecGQL, {})
      if (current !== generation) return
      const annexB = r?.data?.screenMirrorVideoCodec?.annexB ?? null
      if (!annexB) {
        console.warn('[MirrorPipeline] no screenMirrorVideoCodec from server')
        onScreenMirrorOff()
        return
      }
      const config = b64ToBytes(annexB)
      cachedConfig = config
      video.configure(config)
      video.requestIdr()
      // Audio must never block video: a decoder recreate loop or an engine
      // without Opus AudioDecoder support would otherwise leave `connected`
      // false and silently drop every video packet.
      try {
        audio.prepare()
      } catch (e) {
        console.error('[MirrorPipeline] audio prepare failed, continuing video-only', e)
      }
      connected = true
    } catch (e) {
      if (current !== generation) return
      console.error('[MirrorPipeline] failed to fetch screenMirrorVideoCodec', e)
      onDisconnected()
    }
  }

  function handleVideo(rawData: Uint8Array) {
    if (!connected || paused.value) return
    const packet = parseVideoPacket(rawData)
    if (!packet || packet.isAudio) return
    video.decode(packet)
  }

  function handleAudio(rawData: Uint8Array) {
    if (!connected || paused.value || !audio.isEnabled() || audioRef.value?.muted) return
    const packet = parseVideoPacket(rawData)
    if (!packet || !packet.isAudio) return
    audio.decode(packet.data, packet.timestamp)
  }

  const togglePlay = () => {
    paused.value = !paused.value
    if (connected && !paused.value) video.requestIdr()
  }

  const enableAudio = () => audio.enable()
  const isAudioEnabled = () => audio.isEnabled()
  const setAudioMuted = (m: boolean) => audio.setMuted(m)

  function handleConfig(codec: ScreenMirrorVideoCodec | null) {
    if (!connected || !codec?.annexB) return
    const next = b64ToBytes(codec.annexB)
    if (cachedConfig?.length === next.length && cachedConfig.every((b, i) => b === next[i])) return
    video.configure(next)
    cachedConfig = next
    video.requestIdr()
  }

  async function requestKeyFrame() {
    try {
      await gqlFetch(requestScreenMirrorKeyFrameGQL, {})
    } catch (e) {
      console.error('[MirrorPipeline] requestKeyFrame failed', e)
    }
  }

  function cleanup() {
    generation++
    video.close()
    audio.close()
    connected = false
    cachedConfig = null
    paused.value = false
  }

  return {
    supported,
    audioSupported,
    paused,
    connect,
    handleVideo,
    handleAudio,
    handleConfig,
    cleanup,
    togglePlay,
    enableAudio,
    isAudioEnabled,
    setAudioMuted,
  }
}

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    window.location.reload()
  })
}
