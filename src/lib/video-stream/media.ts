import { ref, type Ref } from 'vue'
import { download } from '@/lib/api/file'

export function useVideoStreamMedia(canvasRef: Ref<HTMLCanvasElement | undefined>, audioRef: Ref<HTMLAudioElement | undefined>, fullscreenTarget?: Ref<HTMLElement | undefined>) {
  const muted = ref(true)
  const isFullscreen = ref(false)

  const toggleMute = () => {
    const audio = audioRef.value
    if (audio) {
      audio.muted = !audio.muted
    }
    muted.value = !muted.value
  }

  const syncFullscreen = async () => {
    if (__IS_TAURI__) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      isFullscreen.value = await getCurrentWindow().isFullscreen()
    } else {
      isFullscreen.value = !!document.fullscreenElement
    }
  }

  const toggleFullscreen = async () => {
    if (__IS_TAURI__) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      const win = getCurrentWindow()
      isFullscreen.value = !(await win.isFullscreen())
      await win.setFullscreen(isFullscreen.value)
      return
    }
    const wrapper = fullscreenTarget ? fullscreenTarget.value : canvasRef.value?.closest('.video-wrapper')
    if (!wrapper) return
    if (document.fullscreenElement) {
      document.exitFullscreen()
    } else {
      wrapper.requestFullscreen()
    }
  }

  let unlistenResize: Promise<() => void> | undefined
  const attachFullscreenListener = () => {
    document.addEventListener('fullscreenchange', syncFullscreen)
    if (__IS_TAURI__) {
      unlistenResize = import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().onResized(syncFullscreen))
    }
    void syncFullscreen()
  }

  const detachFullscreenListener = () => {
    document.removeEventListener('fullscreenchange', syncFullscreen)
    void unlistenResize?.then(unlisten => unlisten())
    unlistenResize = undefined
  }

  const takeScreenshot = () => {
    const canvas = canvasRef.value
    if (!canvas) return
    const d = new Date()
    const fileName = 'screenshot-' + [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()].join('') + '.png'
    download(canvas.toDataURL(), fileName)
  }

  return { muted, isFullscreen, toggleMute, toggleFullscreen, attachFullscreenListener, detachFullscreenListener, takeScreenshot }
}
