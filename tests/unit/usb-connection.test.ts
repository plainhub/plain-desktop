import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flush, renderView } from '../helpers/vue-node-renderer'
import { useUsbConnection } from '@/hooks/usb-connection'
import { connectUsbPhone, usbPhones, type UsbPhone } from '@/lib/device/usb-phones'

const io = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@/lib/api/native-invoke', () => ({ invoke: io.invoke, Channel: class {} }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: async () => 'scope' }))

const phone: UsbPhone = { id: '123', name: 'Phone', mode: 'tethering' }
afterEach(() => {
  vi.clearAllMocks()
  usbPhones.value = []
})

it('only claims and connects from a manual request, retains the pending row while busy, and retries an error', async () => {
  let complete!: () => void
  let fail!: (error: string) => void
  let allow = true
  io.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === 'usb_list_devices') return args.channel.onmessage([phone])
    if (cmd === 'usb_claim_prompt') return allow
    if (cmd === 'usb_connect') {
      usbPhones.value = []
      return new Promise<void>((resolve, reject) => { complete = resolve; fail = reject })
    }
    throw Error(cmd)
  })
  let state!: ReturnType<typeof useUsbConnection>
  const view = renderView(defineComponent({
    setup() {
      state = useUsbConnection()
      return () => h('div')
    },
  }))
  try {
    await flush()
    expect(state.pendingPhones.value).toEqual([phone])
    expect(io.invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['usb_list_devices'])
    usbPhones.value = [{ ...phone }]
    await flush()
    expect(io.invoke).toHaveBeenCalledTimes(1)

    allow = false
    await state.requestUsb(phone)
    expect(io.invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['usb_list_devices', 'usb_claim_prompt'])
    expect(state.failure.value?.message).toBe('usb_prompt.failed')
    allow = true
    const first = state.requestUsb(phone)
    await flush()
    expect(state.connecting.value).toEqual(phone)
    expect(usbPhones.value).toEqual([])
    expect(state.pendingPhones.value).toEqual([phone])
    await state.requestUsb(phone)
    expect(io.invoke.mock.calls.filter(([cmd]) => cmd === 'usb_connect')).toHaveLength(1)
    fail('usb_interface_busy')
    await first
    expect(state.connecting.value).toBeUndefined()
    expect(state.failure.value).toEqual({ id: phone.id, message: 'usb_prompt.busy' })
    usbPhones.value = [phone]
    const second = state.requestUsb(phone)
    await flush()
    expect(state.failure.value).toBeUndefined()
    complete()
    await second
    expect(state.pendingPhones.value).toEqual([])
    expect(state.connecting.value).toBeUndefined()
    expect(io.invoke.mock.calls.filter(([cmd]) => cmd === 'usb_claim_prompt')).toEqual(
      Array(3).fill(['usb_claim_prompt', { scope: 'scope', deviceId: phone.id, manual: true }]),
    )
    expect(io.invoke.mock.calls.filter(([cmd]) => cmd === 'usb_connect')).toEqual(
      Array(2).fill(['usb_connect', { scope: 'scope', deviceId: phone.id }]),
    )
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
