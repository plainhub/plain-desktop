import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flush, renderView } from '../helpers/vue-node-renderer'
import { useUsbConnection } from '@/hooks/usb-connection'
import { connectUsbPhone, usbPhones, type UsbPhone } from '@/lib/device/usb-phones'
import { modalQueue } from '@/components/modal'

const io = vi.hoisted(() => ({ invoke: vi.fn(), push: vi.fn() }))
vi.mock('@/lib/api/native-invoke', () => ({ invoke: io.invoke, Channel: class {} }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: async () => 'scope' }))
vi.mock('@/components/modal', async () => ({ modalQueue: (await import('vue')).ref([]), pushModal: io.push }))
vi.mock('@/components/UsbConnectionDialog.vue', () => ({ default: {} }))

const phone: UsbPhone = { id: '123', name: 'Phone', mode: 'tethering' }
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  usbPhones.value = []
})

it('defers prompts until focused, permits manual retry, and never connects on discovery', async () => {
  let focused = false
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hasFocus: () => focused }))
  let claimed = false
  io.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === 'usb_list_devices') args.channel.onmessage([phone])
    if (cmd === 'usb_claim_prompt') {
      if (claimed && !args.manual) return false
      claimed = true
      return true
    }
    throw Error(cmd)
  })
  const menu = ref(false)
  let request!: ReturnType<typeof useUsbConnection>['requestUsb']
  const view = renderView(defineComponent({
    setup() {
      request = useUsbConnection(menu).requestUsb
      return () => h('div')
    },
  }))
  try {
    await flush()
    expect(io.push).not.toHaveBeenCalled()
    focused = true
    modalQueue.value.push({} as never)
    target.dispatchEvent(new Event('focus'))
    await flush()
    expect(io.push).not.toHaveBeenCalled()
    modalQueue.value.pop()
    await flush()
    expect(io.push).toHaveBeenCalledTimes(1)
    usbPhones.value = [phone]
    await flush()
    expect(io.push).toHaveBeenCalledTimes(1)
    menu.value = true
    await request(phone)
    await flush()
    expect(menu.value).toBe(false)
    expect(io.push).toHaveBeenCalledTimes(2)
    expect(io.invoke.mock.calls.map(([cmd]) => cmd)).not.toContain('usb_connect')
  } finally {
    view.unmount()
  }
})

it('does not apply confirmation to a replacement attachment', async () => {
  usbPhones.value = [{ ...phone, id: '456' }]
  await expect(connectUsbPhone(phone)).rejects.toThrow('usb_device_unavailable')
  expect(io.invoke).not.toHaveBeenCalled()
  usbPhones.value = [phone]
  io.invoke.mockResolvedValueOnce({})
  await connectUsbPhone(phone)
  expect(io.invoke).toHaveBeenCalledExactlyOnceWith('usb_connect', { scope: 'scope', deviceId: phone.id })
})
