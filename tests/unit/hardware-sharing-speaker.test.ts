import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('@/lib/api/gql-client', () => ({ nativeGqlFetch: vi.fn() }))
vi.mock('@/lib/device/login-peers', () => {
  const loginPeers = ref<LoginPeer[]>([])
  return { loginPeers, findLoginPeer: (id: string) => loginPeers.value.find(peer => peer.id === id) }
})

import { nativeGqlFetch } from '@/lib/api/gql-client'
import { loginPeers, type LoginPeer } from '@/lib/device/login-peers'
import { DeviceType, PeerStatus } from '@/lib/status'
import { loadHardwareTarget, readHardwareSessions, retainOfflineTargets, hardwareCandidates, startHardware, stopHardware } from '@/views/home/hardware-sharing'

const peer = (id: string, online = true, status = PeerStatus.PAIRED) =>
  ({ id, name: id, deviceType: DeviceType.PHONE, online, status }) as LoginPeer

beforeEach(() => vi.mocked(nativeGqlFetch).mockReset())

it('checks only online paired peers and does not offer a device without speaker capability', async () => {
  loginPeers.value = [peer('phone'), peer('tablet'), peer('unsupported'), peer('unreachable'), peer('offline', false), peer('unpaired', true, PeerStatus.UNPAIRED)]
  const app = (capabilities: string[], access: string[]) => ({ data: { app: { capabilities, access } } })
  vi.mocked(nativeGqlFetch)
    .mockResolvedValueOnce(app(['HARDWARE_SPEAKER'], ['HARDWARE_SPEAKER']))
    .mockResolvedValueOnce(app(['HARDWARE_SPEAKER'], []))
    .mockResolvedValueOnce(app(['SCREEN_MIRROR'], []))
    .mockRejectedValueOnce(new Error('connection lost'))

  const [phonePeer, tablet, unsupported, unreachable] = hardwareCandidates()
  expect([await loadHardwareTarget(phonePeer), await loadHardwareTarget(tablet)]).toEqual([
    { id: 'phone', name: 'phone', deviceType: DeviceType.PHONE, app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] } },
    { id: 'tablet', name: 'tablet', deviceType: DeviceType.PHONE, app: { capabilities: ['HARDWARE_SPEAKER'], access: [] } },
  ])
  expect(await loadHardwareTarget(unsupported)).toBeUndefined()
  await expect(loadHardwareTarget(unreachable)).rejects.toThrow('connection lost')
  expect(vi.mocked(nativeGqlFetch).mock.calls.map(call => call[3])).toEqual(
    ['phone', 'tablet', 'unsupported', 'unreachable'].map(peerId => ({ kind: 'PEER', peerId })),
  )
})

it('pins session calls to the selected peer and retains READY rather than claiming playback', async () => {
  const session = { id: 'speaker-session', type: 'SPEAKER', status: 'READY', peerId: 'host', closeReason: null }
  vi.mocked(nativeGqlFetch)
    .mockResolvedValueOnce({ data: { startHardwareSession: session } })
    .mockResolvedValueOnce({ data: { hardwareSessions: [session] } })
    .mockResolvedValueOnce({ data: { stopHardwareSession: true } })

  expect(await startHardware('phone', 'SPEAKER')).toEqual(session)
  expect(await readHardwareSessions('phone')).toEqual([session])
  expect(await stopHardware('phone', session.id)).toBe(true)
  expect(vi.mocked(nativeGqlFetch).mock.calls).toEqual([
    [expect.stringContaining('startHardwareSession(type: $type)'), { type: 'SPEAKER' }, 5000, { kind: 'PEER', peerId: 'phone' }],
    [expect.stringContaining('hardwareSessions'), undefined, 5000, { kind: 'PEER', peerId: 'phone' }],
    [expect.stringContaining('stopHardwareSession(id: $id)'), { id: session.id }, 5000, { kind: 'PEER', peerId: 'phone' }],
  ])
})

it('retains only known paired speakers while offline', () => {
  loginPeers.value = [peer('phone', false), peer('revoked', false, PeerStatus.UNPAIRED)]
  expect(retainOfflineTargets([], [
    { id: 'phone', name: 'phone', deviceType: DeviceType.PHONE, app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] } },
    { id: 'revoked', name: 'revoked', deviceType: DeviceType.PHONE, app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] } },
  ])).toEqual([{ id: 'phone', name: 'phone', deviceType: DeviceType.PHONE, app: { capabilities: ['HARDWARE_SPEAKER'], access: ['HARDWARE_SPEAKER'] }, offline: true }])
})
