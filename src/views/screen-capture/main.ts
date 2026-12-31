import { bootstrapErrorDetail } from '@/bootstrap/bootstrap-error-detail'
import { installNativeReload, invoke } from '@/lib/api/native-invoke'
import { bootstrapScreenCapture } from './bootstrap'

installNativeReload()
void bootstrapScreenCapture().catch(async (error: unknown) => {
  console.error('screen capture bootstrap failed', error)
  const overlayGeneration = Number(new URLSearchParams(window.location.search).get('overlayGeneration'))
  if (!Number.isSafeInteger(overlayGeneration) || overlayGeneration <= 0) return
  try {
    await invoke('screen_capture_report_bootstrap_error', { overlayGeneration, detail: bootstrapErrorDetail(error) })
  } catch (reportError) {
    console.error('screen capture bootstrap failure could not be reported', reportError)
  }
})
