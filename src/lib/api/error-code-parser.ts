import { AccessErrorCode } from './access-error-code'
import { AuthErrorCode } from './auth-error-code'
import { PairingErrorCode } from './pairing-error-code'
import { SubscriptionErrorCode } from './subscription-error-code'

function parser<T extends string>(values: Record<string, T>) {
  const codes = new Set<string>(Object.values(values))
  return (value: unknown): T | undefined => typeof value === 'string' && codes.has(value) ? value as T : undefined
}

export const parseAccessErrorCode = parser(AccessErrorCode)
export const parseAuthErrorCode = parser(AuthErrorCode)
export const parsePairingErrorCode = parser(PairingErrorCode)
export const parseSubscriptionErrorCode = parser(SubscriptionErrorCode)
