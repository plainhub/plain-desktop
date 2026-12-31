import { shallowRef } from 'vue'
import { Channel, invoke } from '@/lib/api/native-invoke'
import { nativeViewScope } from '@/lib/api/native-client'

export interface UsbPhone {
  id: string
  name: string
  mode: 'files' | 'tethering' | 'unknown'
  connected: boolean
}

export const usbPhones = shallowRef<UsbPhone[]>([])
let subscription: Promise<void> | undefined

export function watchUsbPhones() {
  return subscription ??= nativeViewScope().then(scope => {
    const channel = new Channel<UsbPhone[]>()
    channel.onmessage = phones => { usbPhones.value = phones }
    return invoke<void>('usb_list_devices', { scope, channel })
  }).catch(error => {
    subscription = undefined
    throw error
  })
}

export async function claimUsbPrompt(phone: UsbPhone, manual: boolean) {
  return invoke<boolean>('usb_claim_prompt', { scope: await nativeViewScope(), deviceId: phone.id, manual })
}

export async function connectUsbPhone(phone: UsbPhone) {
  const scope = await nativeViewScope()
  if (!usbPhones.value.some(item => item.id === phone.id && !item.connected)) throw new Error('usb_device_unavailable')
  await invoke('usb_connect', { scope, deviceId: phone.id })
}

export async function disconnectUsbPhone(phone: UsbPhone) {
  const scope = await nativeViewScope()
  if (!usbPhones.value.some(item => item.id === phone.id && item.connected)) throw new Error('usb_device_unavailable')
  if (!await invoke<boolean>('usb_disconnect', { scope, deviceId: phone.id })) throw new Error('usb_device_unavailable')
}
