import { resolveResource } from '@tauri-apps/api/path'
import { openUrl, revealItemInDir } from '@/lib/tauri-plugins'
import type { SpeakerOutput } from './speaker-state'
import { Channel, invoke } from '@/lib/api/native-invoke'
import { readHardwareTarget, type HardwareType } from '@/lib/api/hardware'
export { readHardwareAccess, readHardwareSessions, startHardware, stopHardware, readCameraControls, setCameraFacing, type HardwareType, type CameraControls, type HardwareSession } from '@/lib/api/hardware'
import { findLoginPeer, loginPeers } from '@/lib/device/login-peers'
import { type DeviceType, PeerStatus } from '@/lib/status'
import type { GqlResultType } from '@/lib/api/graphql/operations'

export interface HardwareTarget {
  id: string
  name: string
  deviceType: DeviceType
  app: GqlResultType<'hardwareTargetGQL'>['app']
  offline?: boolean
}

export function hardwareCandidates() {
  return loginPeers.value.filter((peer) => peer.status === PeerStatus.PAIRED && peer.online === true)
}

export async function loadHardwareTarget(peer: ReturnType<typeof hardwareCandidates>[number]): Promise<HardwareTarget | undefined> {
  const app = await readHardwareTarget(peer.id)
  if (app.capabilities.some(value => value.startsWith('HARDWARE_'))) {
    return { id: peer.id, name: peer.name, deviceType: peer.deviceType, app }
  }
}

export function retainOfflineTargets(found: HardwareTarget[], known: HardwareTarget[]): HardwareTarget[] {
  return [...found, ...known.flatMap((target) => {
    const peer = findLoginPeer(target.id)
    return peer?.status === PeerStatus.PAIRED && peer.online === false
      && !found.some((item) => item.id === peer.id)
      ? [{ ...target, name: peer.name, offline: true }] : []
  })]
}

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
  usesCable?: boolean
  cableVerified?: boolean
  cable?: 'ready' | 'output' | 'missing'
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

export const openCableSetup = () => invoke<void>('native_cable_setup')

export async function revealCablePackage() {
  await revealItemInDir(await resolveResource('VBCABLE_Driver_Pack46.zip'))
}
