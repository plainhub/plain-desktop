import { onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import { modalQueue, pushModal } from '@/components/modal'
import UsbConnectionDialog from '@/components/UsbConnectionDialog.vue'
import { claimUsbPrompt, usbPhones, watchUsbPhones, type UsbPhone } from '@/lib/device/usb-phones'

export function useUsbConnection(menu: Ref<boolean>) {
  const focused = ref(false)
  const updateFocus = () => { focused.value = document.hasFocus() && !document.hidden }

  onMounted(() => {
    window.addEventListener('focus', updateFocus)
    window.addEventListener('blur', updateFocus)
    document.addEventListener('visibilitychange', updateFocus)
    updateFocus()
    void watchUsbPhones().catch(console.error)
  })
  onUnmounted(() => {
    focused.value = false
    window.removeEventListener('focus', updateFocus)
    window.removeEventListener('blur', updateFocus)
    document.removeEventListener('visibilitychange', updateFocus)
  })

  function available(phone: UsbPhone) {
    return focused.value && !modalQueue.value.length && usbPhones.value.some(item => item.id === phone.id)
  }

  async function requestUsb(phone: UsbPhone, manual = true) {
    if (!available(phone)) return
    try {
      if (!await claimUsbPrompt(phone, manual) || !available(phone) || (!manual && menu.value)) return
      await pushModal(UsbConnectionDialog, { phone })
      menu.value = false
    } catch (error) {
      console.error(error)
    }
  }

  // The native attachment claim is shared by all windows and survives page reloads.
  watch([usbPhones, focused, () => modalQueue.value.length, menu], async () => {
    const [phone] = usbPhones.value
    if (!phone || usbPhones.value.length !== 1 || menu.value || !available(phone)) return
    await requestUsb(phone, false)
  })
  return { usbPhones, requestUsb }
}
