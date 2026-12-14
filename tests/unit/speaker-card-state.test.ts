import { describe, expect, it } from 'vitest'
import { speakerCardState, type SpeakerOutput, type SpeakerCardState } from '@/views/home/speaker-state'
import type { HardwareSession } from '@/views/home/hardware-sharing'

describe('Mac speaker card', () => {
  it.each([
    ['unsupported', undefined, 'unsupported'],
    ['missing', undefined, 'setup'],
    ['available', undefined, 'ready'],
    ['selected', 'READY', 'connecting'],
    ['available', 'ACTIVE', 'select-output'],
    ['selected', 'ACTIVE', 'playing'],
    ['selected', 'CLOSED', 'restore-output'],
    ['available', 'CLOSED', 'ready'],
  ] satisfies Array<[SpeakerOutput, HardwareSession['status'] | undefined, SpeakerCardState]>)(
    'uses the Mac output %s and device session %s independently',
    (output, session, expected) => expect(speakerCardState(output, session)).toBe(expected),
  )
})
