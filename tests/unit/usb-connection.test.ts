import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flush, renderView } from '../helpers/vue-node-renderer'
import { useUsbConnection } from '@/hooks/usb-connection'
import { connectUsbPhone, disconnectUsbPhone, usbPhones, type UsbPhone } from '@/lib/device/usb-phones'

const io = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@/lib/api/native-invoke', () => ({ invoke: io.invoke, Channel: class {} }))
vi.mock('@/lib/api/native-client', () => ({ nativeViewScope: async () => 'scope' }))

const phone: UsbPhone = { id: '123', name: 'Phone', mode: 'tethering', connected: false }
const attached = { ...phone, id: '456', connected: true }
afterEach(() => {
  vi.clearAllMocks()
  usbPhones.value = []
})

it('only performs explicit operations, uses the actual native attachment id and follows authoritative catalog changes', async () => {
  let complete!: () => void
  let fail!: (error: string) => void
  let disconnect!: (result: boolean) => void
  let allow = true
  io.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === 'usb_list_devices') return args.channel.onmessage([phone])
    if (cmd === 'usb_claim_prompt') return allow
    if (cmd === 'usb_connect') {
      usbPhones.value = []
      return new Promise<void>((resolve, reject) => { complete = resolve; fail = reject })
    }
    if (cmd === 'usb_disconnect') return new Promise<boolean>(resolve => { disconnect = resolve })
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
    expect(state.phones.value).toEqual([phone])
    expect(state.hasPending.value).toBe(true)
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
    expect(state.working.value).toEqual(phone)
    expect(state.phones.value).toEqual([])
    expect(state.hasPending.value).toBe(true)
    await state.requestUsb(phone)
    expect(io.invoke.mock.calls.filter(([cmd]) => cmd === 'usb_connect')).toHaveLength(1)
    fail('usb_interface_busy')
    await first
    expect(state.working.value).toBeUndefined()
    expect(state.failure.value).toEqual({ id: phone.id, message: 'usb_prompt.busy' })
    usbPhones.value = [phone]
    const second = state.requestUsb(phone)
    await flush()
    expect(state.failure.value).toBeUndefined()
    // Native publishes the changed AOA attachment id before resolving the first command.
    usbPhones.value = [attached]
    expect(state.phones.value).toEqual([attached])
    complete()
    await second
    expect(state.hasPending.value).toBeFalsy()
    expect(state.working.value).toBeUndefined()

    const rejected = state.requestUsb(attached)
    await flush()
    disconnect(false)
    await rejected
    expect(state.failure.value?.message).toBe('usb_prompt.disconnect_failed')
    expect(state.phones.value).toEqual([attached])
    const release = state.requestUsb(attached)
    await flush()
    expect(state.working.value).toEqual(attached)
    expect(state.failure.value).toBeUndefined()
    const available = { ...attached, connected: false }
    usbPhones.value = [available]
    disconnect(true)
    await release
    expect(state.phones.value).toEqual([available])
    expect(state.hasPending.value).toBe(true)
    const retry = state.requestUsb(available)
    await flush()
    usbPhones.value = [attached]
    complete()
    await retry
    expect(state.phones.value).toEqual([attached])
    expect(state.hasPending.value).toBeFalsy()

    expect(io.invoke.mock.calls.filter(([cmd]) => cmd === 'usb_claim_prompt')).toEqual([
      ...Array(3).fill(['usb_claim_prompt', { scope: 'scope', deviceId: phone.id, manual: true }]),
      ['usb_claim_prompt', { scope: 'scope', deviceId: attached.id, manual: true }],
    ])
    expect(io.invoke.mock.calls.filter(([cmd]) => cmd === 'usb_connect')).toEqual([
      ...Array(2).fill(['usb_connect', { scope: 'scope', deviceId: phone.id }]),
      ['usb_connect', { scope: 'scope', deviceId: attached.id }],
    ])
    expect(io.invoke.mock.calls.filter(([cmd]) => cmd === 'usb_disconnect')).toEqual(
      Array(2).fill(['usb_disconnect', { scope: 'scope', deviceId: attached.id }]),
    )
  } finally {
    view.unmount()
  }
})

it('does not connect or disconnect a replaced attachment or a stale state', async () => {
  usbPhones.value = [attached]
  await expect(connectUsbPhone(phone)).rejects.toThrow('usb_device_unavailable')
  await expect(connectUsbPhone(attached)).rejects.toThrow('usb_device_unavailable')
  await expect(disconnectUsbPhone(phone)).rejects.toThrow('usb_device_unavailable')
  expect(io.invoke).not.toHaveBeenCalled()
  usbPhones.value = [phone]
  io.invoke.mockResolvedValueOnce({})
  await connectUsbPhone(phone)
  expect(io.invoke).toHaveBeenCalledExactlyOnceWith('usb_connect', { scope: 'scope', deviceId: phone.id })
  await expect(disconnectUsbPhone(phone)).rejects.toThrow('usb_device_unavailable')
})
