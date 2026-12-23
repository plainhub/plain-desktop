import { debugLog } from '@/lib/log'
/**
 * Server time synchronization for anti-replay protection.
 *
 * The server injects `window.__SERVER_TIME__` into index.html on page load.
 * We compute the offset once; on localhost dev it stays 0 (same clock).
 */
import { bytesToHex } from '../strutil'

const { __SERVER_TIME__ } = globalThis as typeof globalThis & { __SERVER_TIME__?: number }
const serverTimeOffset = __SERVER_TIME__ ? __SERVER_TIME__ - Date.now() : 0

export function getSyncedTimestamp(): number {
  debugLog(`Server time offset: ${serverTimeOffset} ms`)
  return Date.now() + serverTimeOffset
}

function generateNonce(): string {
  const arr = new Uint8Array(16)
  crypto.getRandomValues(arr)
  return bytesToHex(arr)
}

/**
 * Wrap a GraphQL JSON payload with timestamp and nonce for replay protection.
 * Format: "TIMESTAMP|NONCE|JSON"
 */
export function wrapWithReplayProtection(json: string): string {
  return `${getSyncedTimestamp()}|${generateNonce()}|${json}`
}
