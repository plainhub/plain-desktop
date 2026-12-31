import { computed, onMounted, shallowRef } from 'vue'
import { claimUsbPrompt, connectUsbPhone, usbPhones, watchUsbPhones, type UsbPhone } from '@/lib/device/usb-phones'

export function useUsbConnection() {
  const connecting = shallowRef<UsbPhone>()
  const failure = shallowRef<{ id: string; message: string }>()
  const pendingPhones = computed(() => {
    const phone = connecting.value
    return phone && !usbPhones.value.some(item => item.id === phone.id) ? [...usbPhones.value, phone] : usbPhones.value
  })

  onMounted(() => { void watchUsbPhones().catch(console.error) })

  async function requestUsb(phone: UsbPhone) {
    if (connecting.value) return
    connecting.value = phone
    failure.value = undefined
    try {
      if (!await claimUsbPrompt(phone, true)) throw Error('usb_device_unavailable')
      await connectUsbPhone(phone)
    } catch (error) {
      const code = error instanceof Error ? error.message : error
      const message = code === 'usb_interface_busy' || code === 'usb_already_in_use'
        ? 'usb_prompt.busy'
        : code === 'usb_access_denied' ? 'access_denied'
          : code === 'usb_timeout' ? 'CONNECTION_TIMEOUT' : 'usb_prompt.failed'
      failure.value = { id: phone.id, message }
    } finally {
      connecting.value = undefined
    }
  }

  return { pendingPhones, connecting, failure, requestUsb }
}
