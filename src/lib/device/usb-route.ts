import { ref } from 'vue'
import { Channel, invoke } from '@/lib/api/native-invoke'

export const usbPeerId = ref<string | null>(null)

export function watchDeviceRoute() {
  const channel = new Channel<string | null>()
  channel.onmessage = id => { usbPeerId.value = id }
  void invoke('native_register_network_changes', { channel, deviceRoute: true }).catch(console.error)
}
