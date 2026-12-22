import { onBeforeUnmount, ref, shallowReactive, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { download } from '@/lib/api/file'
import { saveBlobToDir, revealInFolder } from '@/lib/download-dir'
import toast from '@/components/toaster'
import { useVideoRecording } from '@/lib/video-stream/recording'
import { useCamera } from './use-camera'

type Shot = { url: string, name: string, path?: string, preview: string }

export function useCameraCapture(canvas: Ref<HTMLCanvasElement | undefined>) {
  const { t } = useI18n()
  const video = ref(false)
  const recent = shallowReactive<{ photo?: Shot, video?: Shot }>({})
  const saving = ref(false)
  const pending = ref(false)
  const lastPath = ref<string>()
  let disposed = false
  let poster = ''
  const { recording, recordingTime, paused, togglePause, toggleRecording, stopRecording } = useVideoRecording(canvas, (blob, ext) => {
    void save(blob, ext, poster)
  })
  const camera = useCamera(canvas, () => {
    pending.value = false
    stopRecording()
  })
  watch(recording, active => { if (!active) camera.resume() })
  function captureError() {
    saving.value = pending.value = false
    toast(t('camera_save_error'), 'error')
  }

  async function save(blob: Blob, ext: string, preview?: string) {
    const name = 'Camera-' + Date.now() + '.' + ext
    const url = URL.createObjectURL(blob)
    const kind = ext === 'jpg' ? 'photo' : 'video'
    saving.value = true
    try {
      let path: string | undefined
      if (__IS_TAURI__) {
        path = await saveBlobToDir(blob, name)
        lastPath.value = path
      } else download(url, name)
      if (disposed) {
        setTimeout(() => URL.revokeObjectURL(url), 10000)
        return
      }
      const previous = recent[kind]
      recent[kind] = { url, name, path, preview: preview || url }
      if (previous) URL.revokeObjectURL(previous.url)
    } catch {
      URL.revokeObjectURL(url)
      captureError()
    } finally {
      saving.value = false
    }
  }

  function shoot() {
    if (!camera.ready.value || pending.value || saving.value || !camera.canCapture) return
    pending.value = true
    camera.capture(() => {
      pending.value = false
      const element = canvas.value
      if (!element) return
      try {
        if (video.value && !recording.value) {
          poster = element.toDataURL('image/jpeg', 0.55)
          toggleRecording()
        } else {
          saving.value = true
          element.toBlob(blob => blob ? save(blob, 'jpg') : captureError(), 'image/jpeg', 0.96)
        }
      } catch {
        captureError()
      } finally {
        if (!recording.value) camera.resume()
      }
    }, captureError)
  }

  onBeforeUnmount(() => {
    disposed = true
    for (const item of Object.values(recent)) URL.revokeObjectURL(item.url)
  })

  return { ...camera, video, recent, recording, recordingTime, paused, togglePause, stopRecording, shoot, saving, pending, lastPath, revealInFolder }
}
