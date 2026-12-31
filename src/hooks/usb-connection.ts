import { computed, onMounted, shallowRef } from 'vue'
import { claimUsbPrompt, connectUsbPhone, disconnectUsbPhone, usbPhones, watchUsbPhones, type UsbPhone } from '@/lib/device/usb-phones'

export function useUsbConnection() {
  const working = shallowRef<UsbPhone>()
  const failure = shallowRef<{ id: string; message: string }>()
  const hasPending = computed(() => usbPhones.value.some(phone => !phone.connected) || (!!working.value && !working.value.connected))

  onMounted(() => { void watchUsbPhones().catch(console.error) })

  async function requestUsb(phone: UsbPhone) {
    if (working.value) return
    working.value = phone
    failure.value = undefined
    try {
      if (phone.connected) {
        await disconnectUsbPhone(phone)
      } else {
        if (!await claimUsbPrompt(phone, true)) throw Error('usb_device_unavailable')
        await connectUsbPhone(phone)
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : error
      const message = phone.connected ? 'usb_prompt.disconnect_failed'
        : code === 'usb_interface_busy' || code === 'usb_already_in_use' ? 'usb_prompt.busy'
          : code === 'usb_access_denied' ? 'access_denied'
            : code === 'usb_timeout' ? 'CONNECTION_TIMEOUT' : 'usb_prompt.failed'
      failure.value = { id: phone.id, message }
    } finally {
      working.value = undefined
    }
  }

  return { phones: usbPhones, hasPending, working, failure, requestUsb }
}
