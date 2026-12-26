import { ref } from 'vue'
import { Channel, invoke } from '@/lib/api/native-invoke'

export const usbPeerIds = ref<string[]>([])

export function watchDeviceRoute() {
  const channel = new Channel<string[]>()
  channel.onmessage = ids => { usbPeerIds.value = ids }
  void invoke('native_register_network_changes', { channel, deviceRoute: true }).catch(console.error)
}
