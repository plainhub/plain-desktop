import { resolveResource } from '@tauri-apps/api/path'
import { openUrl } from '@/lib/tauri-plugins'
import type { SpeakerOutput } from './speaker-state'
import { Channel, invoke } from '@/lib/api/native-invoke'
import { nativeGqlFetch } from '@/lib/api/gql-client'
import { GqlError, type GraphqlFailure } from '@/lib/api/gql-error'
import { setCameraFacingGQL, startHardwareSessionGQL, stopHardwareSessionGQL } from '@/lib/api/mutation'
import { hardwareSessionsGQL, hardwareTargetGQL } from '@/lib/api/query'
import { findLoginPeer, loginPeers } from '@/lib/device/login-peers'
import { type DeviceType, PeerStatus } from '@/lib/status'
import type { GqlResultType } from '@/lib/api/graphql/operations'

export type HardwareSession = GqlResultType<'startHardwareSessionGQL'>['startHardwareSession']
export type HardwareType = HardwareSession['type']
export interface HardwareTarget {
  id: string
  name: string
  deviceType: DeviceType
  app: GqlResultType<'hardwareTargetGQL'>['app']
  offline?: boolean
}

async function call<Name extends 'hardwareSessionsGQL' | 'hardwareTargetGQL' | 'startHardwareSessionGQL' | 'stopHardwareSessionGQL' | 'setCameraFacingGQL'>(
  id: string, document: string, variables?: Record<string, unknown>,
): Promise<GqlResultType<Name>> {
  const { data, errors } = await nativeGqlFetch<GqlResultType<Name>>(document, variables, 5000, { kind: 'PEER', peerId: id })
  if (errors?.length) throw GqlError.fromGraphql(errors[0] as GraphqlFailure)
  return data
}

export function hardwareCandidates() {
  return loginPeers.value.filter((peer) => peer.status === PeerStatus.PAIRED && peer.online === true)
}

export async function loadHardwareTargets(peers: ReturnType<typeof hardwareCandidates>): Promise<HardwareTarget[]> {
  const result: HardwareTarget[] = []
  for (let offset = 0; offset < peers.length; offset += 4) {
    const responses = await Promise.allSettled(peers.slice(offset, offset + 4).map(async (peer) => {
      const { app } = await call<'hardwareTargetGQL'>(peer.id, hardwareTargetGQL)
      return app.capabilities.some(value => value.startsWith('HARDWARE_')) ? { id: peer.id, name: peer.name, deviceType: peer.deviceType, app } : null
    }))
    for (const entry of responses) if (entry.status === 'fulfilled' && entry.value) result.push(entry.value)
  }
  return result
}

export function retainOfflineTargets(found: HardwareTarget[], known: HardwareTarget[]): HardwareTarget[] {
  return [...found, ...known.flatMap((target) => {
    const peer = findLoginPeer(target.id)
    return peer?.status === PeerStatus.PAIRED && peer.online === false
      && !found.some((item) => item.id === peer.id)
      ? [{ ...target, name: peer.name, offline: true }] : []
  })]
}

export const readHardwareAccess = async (peerId: string) =>
  (await call<'hardwareTargetGQL'>(peerId, hardwareTargetGQL)).app.access

export const readHardwareSessions = async (peerId: string) =>
  (await call<'hardwareSessionsGQL'>(peerId, hardwareSessionsGQL)).hardwareSessions

export const startHardware = async (peerId: string, type: HardwareType) =>
  (await call<'startHardwareSessionGQL'>(peerId, startHardwareSessionGQL, { type })).startHardwareSession

export const setCameraFacing = async (peerId: string, id: string, facing: NonNullable<HardwareSession['cameraFacing']>) =>
  (await call<'setCameraFacingGQL'>(peerId, setCameraFacingGQL, { id, facing })).setCameraFacing

export const stopHardware = async (peerId: string, id: string) =>
  (await call<'stopHardwareSessionGQL'>(peerId, stopHardwareSessionGQL, { id })).stopHardwareSession

export const startStream = (peerId: string, sessionId: string, kind: HardwareType) =>
  kind === 'SPEAKER'
    ? invoke<void>('native_speaker_start', { peerId, sessionId })
    : invoke<void>('native_input_start', { peerId, sessionId, kind })

export const stopStream = (kind: HardwareType) => kind === 'SPEAKER' ? invoke<void>('native_speaker_stop') : invoke<void>('native_input_stop', { kind })

export async function readSpeakerOutput(): Promise<{ output: SpeakerOutput; source?: string }> {
  try {
    const result = await invoke<{ available: boolean; selected: boolean; source?: string | null }>('native_speaker_status')
    return {
      output: !result.available ? 'missing' : result.selected ? 'selected' : 'available',
      source: result.source ?? undefined,
    }
  } catch (error) {
    if (error === 'UNSUPPORTED') return { output: 'unsupported' }
    throw error
  }
}

export const soundSettingsUrl = 'x-apple.systempreferences:com.apple.Sound-Settings.extension'
export const openSoundSettings = (routing?: InputStatus['routing']) => openUrl(routing === 'loopback' ? 'ms-settings:sound' : soundSettingsUrl)

type DriverState = 'missing' | 'ready' | 'installed' | 'inUse' | 'updating' | 'unavailable'
export interface InputStatus {
  routing: 'settings' | 'sink' | 'loopback'
  speaker: DriverState
  speakerUpdateAvailable: boolean
  microphone: DriverState
  microphoneUpdateAvailable: boolean
  camera: 'ready' | 'notDetected' | 'enable' | 'approval' | 'unavailable' | 'location' | 'signature' | 'failed'
}

export const readInputStatus = () => invoke<InputStatus>('native_input_status')
export const openCameraSettings = () => openUrl('x-apple.systempreferences:com.apple.ExtensionsPreferences?extensionPointIdentifier=com.apple.system_extension.cmio.extension-point')
export const activateCamera = (update: (state: InputStatus['camera']) => void) =>
  invoke<void>('native_camera_activate', { channel: new Channel(update) })

export async function openDriverPackage(kind: 'SPEAKER' | 'MICROPHONE', uninstall: boolean) {
  const name = kind === 'SPEAKER' ? 'Speaker' : 'Microphone'
  const path = await resolveResource(`${uninstall ? 'Uninstall-' : ''}PlainApp-${name}.pkg`)
  await invoke<void>('plugin:opener|open_path', { path })
}
