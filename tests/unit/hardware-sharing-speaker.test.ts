import { beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('@/lib/api/gql-client', () => ({ nativeGqlFetch: vi.fn() }))
vi.mock('@/lib/device/login-peers', () => {
  const loginPeers = ref<LoginPeer[]>([])
  return { loginPeers, findLoginPeer: (id: string) => loginPeers.value.find(peer => peer.id === id) }
})

import { nativeGqlFetch } from '@/lib/api/gql-client'
import { loginPeers, type LoginPeer } from '@/lib/device/login-peers'
import { PeerStatus } from '@/lib/status'
import { loadSpeakerTargets, readSpeakerSessions, retainOfflineSpeakers, speakerCandidates, startSpeaker, stopSpeaker } from '@/views/home/speaker'

const peer = (id: string, online = true, status = PeerStatus.PAIRED) =>
  ({ id, name: id, online, status }) as LoginPeer

beforeEach(() => vi.mocked(nativeGqlFetch).mockReset())

it('checks only online paired peers and does not offer a device without speaker capability', async () => {
  loginPeers.value = [peer('phone'), peer('tablet'), peer('unsupported'), peer('unreachable'), peer('offline', false), peer('unpaired', true, PeerStatus.UNPAIRED)]
  const app = (capabilities: string[], access: string[]) => ({ data: { app: { capabilities, access } } })
  vi.mocked(nativeGqlFetch)
    .mockResolvedValueOnce(app(['HARDWARE_SPEAKER'], ['HARDWARE_SPEAKER']))
    .mockResolvedValueOnce(app(['HARDWARE_SPEAKER'], []))
    .mockResolvedValueOnce(app(['SCREEN_MIRROR'], []))
    .mockRejectedValueOnce(new Error('connection lost'))

  expect(await loadSpeakerTargets(speakerCandidates())).toEqual([
    { id: 'phone', name: 'phone', allowed: true },
    { id: 'tablet', name: 'tablet', allowed: false },
  ])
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

  expect(await startSpeaker('phone')).toEqual(session)
  expect(await readSpeakerSessions('phone')).toEqual([session])
  expect(await stopSpeaker('phone', session.id)).toBe(true)
  expect(vi.mocked(nativeGqlFetch).mock.calls).toEqual([
    [expect.stringContaining('startHardwareSession(type: SPEAKER)'), undefined, 5000, { kind: 'PEER', peerId: 'phone' }],
    [expect.stringContaining('hardwareSessions'), undefined, 5000, { kind: 'PEER', peerId: 'phone' }],
    [expect.stringContaining('stopHardwareSession(id: $id)'), { id: session.id }, 5000, { kind: 'PEER', peerId: 'phone' }],
  ])
})

it('retains only known paired speakers while offline', () => {
  loginPeers.value = [peer('phone', false), peer('revoked', false, PeerStatus.UNPAIRED)]
  expect(retainOfflineSpeakers([], [
    { id: 'phone', name: 'phone', allowed: true },
    { id: 'revoked', name: 'revoked', allowed: true },
  ])).toEqual([{ id: 'phone', name: 'phone', allowed: true, offline: true }])
})
