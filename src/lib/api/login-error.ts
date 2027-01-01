import { AuthErrorCode } from '@/lib/api/auth-error-code'
import { PairingErrorCode } from '@/lib/api/pairing-error-code'
import { parseAuthErrorCode, parsePairingErrorCode } from '@/lib/api/error-code-parser'

function errorValue(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? error.code : error instanceof Error ? error.message : error
}

export function loginErrorReason(error: unknown): AuthErrorCode {
  const code = parseAuthErrorCode(errorValue(error))
  return code ?? AuthErrorCode.InternalError
}

export function loginErrorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === 'NotSupportedError') return 'login.browser_unsupported'
  const reason = loginErrorReason(error)
  if (reason === AuthErrorCode.RemoteAccessDisabled) return reason
  if (reason === AuthErrorCode.PasswordSetupRequired || reason === AuthErrorCode.Canceled) return `event_reason.${reason}`
  return `login.${reason}`
}

export function pairingErrorMessage(error: unknown): string {
  switch (parsePairingErrorCode(errorValue(error))) {
    case PairingErrorCode.Timeout: return 'pair_expired'
    case PairingErrorCode.Rejected: return 'pair_rejected'
    case PairingErrorCode.TooManyLoginAttempts: return 'pair_too_many_attempts'
    case PairingErrorCode.InvalidPassword: return 'login.INVALID_PASSWORD'
    default: return 'pair_failed'
  }
}
