import type { HardwareSession } from './hardware-sharing'

export type SpeakerOutput = 'unsupported' | 'missing' | 'available' | 'selected'
export type SpeakerCardState = 'unsupported' | 'setup' | 'ready' | 'connecting' | 'select-output' | 'playing' | 'restore-output'

// A live phone session does not imply Mac system sounds have been routed to it.
export function speakerCardState(output: SpeakerOutput, session?: HardwareSession['status']): SpeakerCardState {
  if (output === 'unsupported') return 'unsupported'
  if (output === 'missing') return 'setup'
  if (session === 'READY') return 'connecting'
  if (session === 'ACTIVE') return output === 'selected' ? 'playing' : 'select-output'
  return output === 'selected' ? 'restore-output' : 'ready'
}
