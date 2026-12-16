import { modalQueue, pushModal } from '@/components/modal'
import { isLocalMode } from './local-mode'

let opening = false

export async function showFileAccessSettings() {
  if (!isLocalMode() || opening) return
  opening = true
  try {
    const { default: dialog } = await import('@/views/home/remote-access/AccessSettingsDialog.vue')
    const existing = modalQueue.value.find(modal => modal.component === dialog)
    if (existing) {
      const props = existing.props.value
      props.fileRequest = (props.fileRequest ?? 0) + 1
    } else {
      await pushModal(dialog, { fileRequest: 1 })
    }
  } finally {
    opening = false
  }
}
