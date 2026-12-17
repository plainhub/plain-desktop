import { Capability } from '@/lib/data'
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTempStore } from '@/stores/temp'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import { GqlError } from '@/lib/api/gql-error'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { readCameraControls, requestCameraKeyFrame, setCameraFacing, setCameraTorch, setCameraZoom, startHardware, stopHardware, type CameraControls } from '@/lib/api/hardware'
import { isVideoDecodeSupported } from '@/lib/video-stream/codec-support'
import { cameraConfig } from '@/lib/video-stream/video-codec'
import { parseVideoPacket } from '@/lib/video-packet'
import { useVideoStreamPipeline } from '@/lib/video-stream/pipeline'
import { VideoStreamSocket } from '@/lib/video-stream/socket'
import toast from '@/components/toaster'

export function zoomStops({ minZoomPercent: min, maxZoomPercent: max }: CameraControls) {
  if (min >= max) return []
  return [...new Set([min, 100, 200, 300, 500, max].filter(n => n >= min && n <= max))]
}

export function useCamera(canvas: Ref<HTMLCanvasElement | undefined>, onStop: () => void) {
  const store = useTempStore()
  const { t } = useI18n()
  const allowed = computed(() => store.app.access.includes('HARDWARE_CAMERA'))
  const supported = computed(() => store.app.capabilities.includes(Capability.HARDWARE_CAMERA) && (__IS_TAURI__ || isVideoDecodeSupported()))
  const ready = ref(false)
  const failure = ref<'inUse' | 'start' | 'stream'>()
  const controls = ref<CameraControls>()
  const switching = ref(false)
  const attempt = ref(0)
  const mounted = ref(false)
  const client = bindGraphqlClient()
  let id = ''
  let deadline: ReturnType<typeof setTimeout>
  let close = () => {}
  function fail() {
    close()
    failure.value = 'stream'
  }
  const pipeline = useVideoStreamPipeline(canvas, ref(), () => {
    ready.value = true
    clearTimeout(deadline)
  }, fail, fail, () => requestCameraKeyFrame(client, id))

  watch([mounted, supported, allowed, attempt], async ([live, capable, granted], _, cleanup) => {
    failure.value = undefined
    if (!live || !capable || !granted) return
    let disposed = false
    let initialized = false
    const socket = new VideoStreamSocket({
      onConnected() {},
      onAudio() {},
      onDisconnected: fail,
      onVideo(data) {
        if (disposed) return
        if (initialized) return pipeline.handleVideo(data)
        const packet = parseVideoPacket(data)
        if (!packet?.isKeyFrame) return
        const config = cameraConfig(packet.data)
        if (!config) return fail()
        initialized = true
        void pipeline.connect(socket.connection, config).then(() => {
          if (!disposed) pipeline.handleVideo(data)
        })
        void readCameraControls(client, id).then(state => {
          if (!disposed) controls.value = state
        }).catch(() => { if (!disposed) toast(t('hardware_camera_failed'), 'error') })
      },
    })
    close = () => {
      if (disposed) return
      disposed = true
      clearTimeout(deadline)
      onStop()
      pipeline.cleanup()
      socket.disconnect()
      if (id) void stopHardware(client, id).catch(console.warn)
      id = ''
      ready.value = switching.value = false
      controls.value = undefined
    }
    cleanup(close)
    deadline = setTimeout(fail, 15000)
    try {
      const session = await startHardware(client, 'CAMERA').catch(error => {
        if (disposed) return
        close()
        failure.value = error instanceof GqlError && error.code === AccessErrorCode.NoPermission
          ? 'stream'
          : error instanceof GqlError && error.message === 'Hardware is already in use'
            ? 'inUse'
            : 'start'
      })
      if (!session) return
      if (disposed) {
        await stopHardware(client, session.id)
        return
      }
      id = session.id
      socket.connect(id)
    } catch {
      if (!disposed) fail()
    }
  }, { flush: 'post' })

  function hide() { mounted.value = false }
  function show() { mounted.value = true }
  onMounted(() => {
    show()
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', show)
    close()
  })

  const nextFacing = computed(() => controls.value?.availableFacings.find(value => value !== controls.value?.facing))
  async function update(operation: (session: string) => Promise<CameraControls>) {
    if (!id || switching.value) return
    const session = id
    switching.value = true
    try {
      const state = await operation(session)
      if (id === session) controls.value = state
    } catch {
      if (id === session) toast(t('hardware_camera_failed'), 'error')
    } finally {
      if (id === session) switching.value = false
    }
  }

  return {
    allowed, supported, ready, failure, controls, switching, nextFacing,
    canCapture: isVideoDecodeSupported(),
    retry: () => attempt.value++,
    flip: () => {
      const facing = nextFacing.value
      if (facing) void update(session => setCameraFacing(client, session, facing))
    },
    zoom: (percent: number) => update(session => setCameraZoom(client, session, percent)),
    torch: () => update(session => setCameraTorch(client, session, !controls.value?.torch)),
    capture: pipeline.withCanvas,
    resume: pipeline.resumeNative,
  }
}
