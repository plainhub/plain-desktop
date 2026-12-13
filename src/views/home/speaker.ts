import { resolveResource } from '@tauri-apps/api/path'
import { openUrl } from '@/lib/tauri-plugins'
import type { SpeakerOutput } from './speaker-state'
import { invoke } from '@/lib/api/native-invoke'
import { nativeGqlFetch } from '@/lib/api/gql-client'
import { GqlError, type GraphqlFailure } from '@/lib/api/gql-error'
import { startHardwareSessionGQL, stopHardwareSessionGQL } from '@/lib/api/mutation'
import { hardwareSessionsGQL, hardwareSpeakerTargetGQL } from '@/lib/api/query'
import { Capability } from '@/lib/data'
import { findLoginPeer, loginPeers } from '@/lib/device/login-peers'
import { PeerStatus } from '@/lib/status'
import type { GqlResultType } from '@/lib/api/graphql/operations'

export type SpeakerSession = GqlResultType<'startHardwareSessionGQL'>['startHardwareSession']
export interface SpeakerTarget {
  id: string
  name: string
  allowed: boolean
  offline?: boolean
}

async function call<Name extends 'hardwareSessionsGQL' | 'hardwareSpeakerTargetGQL' | 'startHardwareSessionGQL' | 'stopHardwareSessionGQL'>(
  id: string, document: string, variables?: Record<string, unknown>,
): Promise<GqlResultType<Name>> {
  const { data, errors } = await nativeGqlFetch<GqlResultType<Name>>(document, variables, 5000, { kind: 'PEER', peerId: id })
  if (errors?.length) throw GqlError.fromGraphql(errors[0] as GraphqlFailure)
  return data
}

export function speakerCandidates() {
  return loginPeers.value.filter((peer) => peer.status === PeerStatus.PAIRED && peer.online === true)
}

export async function loadSpeakerTargets(peers: ReturnType<typeof speakerCandidates>): Promise<SpeakerTarget[]> {
  const result: SpeakerTarget[] = []
  for (let offset = 0; offset < peers.length; offset += 4) {
    const responses = await Promise.allSettled(peers.slice(offset, offset + 4).map(async (peer) => {
      const { app } = await call<'hardwareSpeakerTargetGQL'>(peer.id, hardwareSpeakerTargetGQL)
      return app.capabilities.includes(Capability.HARDWARE_SPEAKER)
        ? { id: peer.id, name: peer.name, allowed: app.access.includes('HARDWARE_SPEAKER') } : null
    }))
    for (const entry of responses) if (entry.status === 'fulfilled' && entry.value) result.push(entry.value)
  }
  return result
}

export function retainOfflineSpeakers(found: SpeakerTarget[], known: SpeakerTarget[]): SpeakerTarget[] {
  return [...found, ...known.flatMap((target) => {
    const peer = findLoginPeer(target.id)
    return peer?.status === PeerStatus.PAIRED && peer.online === false
      && !found.some((item) => item.id === peer.id)
      ? [{ ...target, name: peer.name, offline: true }] : []
  })]
}

export const readSpeakerSessions = async (peerId: string) =>
  (await call<'hardwareSessionsGQL'>(peerId, hardwareSessionsGQL)).hardwareSessions

export const startSpeaker = async (peerId: string) =>
  (await call<'startHardwareSessionGQL'>(peerId, startHardwareSessionGQL)).startHardwareSession

export const stopSpeaker = async (peerId: string, id: string) =>
  (await call<'stopHardwareSessionGQL'>(peerId, stopHardwareSessionGQL, { id })).stopHardwareSession

export const startSpeakerAudio = (peerId: string, sessionId: string) =>
  invoke<void>('native_speaker_start', { peerId, sessionId })

export const stopSpeakerAudio = () => invoke<void>('native_speaker_stop')


export async function readSpeakerOutput(): Promise<SpeakerOutput> {
  try {
    const result = await invoke<{ available: boolean; selected: boolean }>('native_speaker_status')
    return !result.available ? 'missing' : result.selected ? 'selected' : 'available'
  } catch (error) {
    if (error === 'UNSUPPORTED') return 'unsupported'
    throw error
  }
}

export const openSoundSettings = () => openUrl('x-apple.systempreferences:com.apple.Sound-Settings.extension')

export const openSpeakerInstaller = async () =>
  invoke<void>('plugin:opener|open_path', { path: await resolveResource('PlainApp-Speaker.pkg') })
