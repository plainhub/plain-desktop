import { computed, ref, type Ref } from 'vue'
import { download } from '@/lib/api/file'
import toast from '@/components/toaster'
import { useI18n } from 'vue-i18n'

/**
 * Client-side screen recording composable.
 * Captures the canvas + audio via canvas.captureStream() and downloads the
 * recording as a WebM/MP4 file on the PC.
 */
export function useVideoRecording(canvasRef: Ref<HTMLCanvasElement | undefined>, save?: (blob: Blob, ext: string) => void) {
  const { t } = useI18n()
  const recording = ref(false)
  const pausedAt = ref<number>()
  const paused = computed(() => pausedAt.value !== undefined)
  const recordingTime = ref('00:00')

  let mediaRecorder: MediaRecorder | null = null
  let timerInterval: ReturnType<typeof setInterval> | null = null
  let startTime = 0

  const updateTimer = () => {
    if (paused.value) return
    const elapsed = Math.floor((Date.now() - startTime) / 1000)
    const minutes = String(Math.floor(elapsed / 60)).padStart(2, '0')
    const seconds = String(elapsed % 60).padStart(2, '0')
    recordingTime.value = `${minutes}:${seconds}`
  }

  const startRecording = () => {
    const canvas = canvasRef.value
    if (!canvas || canvas.width === 0 || canvas.height === 0) {
      toast(t('recording_no_stream'), 'error')
      return
    }

    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      toast(t('recording_not_supported'), 'error')
      return
    }

    const mimeTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4',
    ]

    let selectedMime = ''
    for (const mime of mimeTypes) {
      if (MediaRecorder.isTypeSupported(mime)) {
        selectedMime = mime
        break
      }
    }

    if (!selectedMime) {
      toast(t('recording_not_supported'), 'error')
      return
    }

    const recordedChunks: Blob[] = []

    let stream: MediaStream | undefined
    try {
      stream = canvas.captureStream(30)
      mediaRecorder = new MediaRecorder(stream, {
        mimeType: selectedMime,
        videoBitsPerSecond: 5_000_000,
      })
    } catch {
      stream?.getTracks().forEach(track => track.stop())
      toast(t('recording_not_supported'), 'error')
      return
    }

    mediaRecorder.ondataavailable = (event: BlobEvent) => {
      if (event.data.size > 0) {
        recordedChunks.push(event.data)
      }
    }

    mediaRecorder.onstop = () => {
      stream?.getTracks().forEach(track => track.stop())
      if (recordedChunks.length === 0) return

      const blob = new Blob(recordedChunks, { type: selectedMime })

      const ext = selectedMime.startsWith('video/mp4') ? 'mp4' : 'webm'
      if (save) return save(blob, ext)
      const url = URL.createObjectURL(blob)
      const d = new Date()
      const fileName =
        'screen-recording-' +
        [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()].join('') +
        '.' + ext

      download(url, fileName)

      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }

    mediaRecorder.onerror = () => {
      recording.value = false
      clearTimer()
      toast(t('recording_failed'), 'error')
    }

    try {
      mediaRecorder.start(1000)
    } catch {
      stream.getTracks().forEach(track => track.stop())
      toast(t('recording_failed'), 'error')
      return
    }
    recording.value = true
    startTime = Date.now()
    recordingTime.value = '00:00'
    timerInterval = setInterval(updateTimer, 1000)
  }

  const togglePause = () => {
    if (!mediaRecorder || !recording.value) return
    if (pausedAt.value !== undefined) {
      mediaRecorder.resume()
      startTime += Date.now() - pausedAt.value
      pausedAt.value = undefined
    } else {
      mediaRecorder.pause()
      updateTimer()
      pausedAt.value = Date.now()
    }
  }

  const stopRecording = () => {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop()
    }
    mediaRecorder = null
    recording.value = false
    clearTimer()
  }

  const clearTimer = () => {
    pausedAt.value = undefined
    if (timerInterval) {
      clearInterval(timerInterval)
      timerInterval = null
    }
  }

  const toggleRecording = () => {
    if (recording.value) {
      stopRecording()
    } else {
      startRecording()
    }
  }

  return {
    recording,
    recordingTime,
    paused,
    togglePause,
    toggleRecording,
    stopRecording,
  }
}
