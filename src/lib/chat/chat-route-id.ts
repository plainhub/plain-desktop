import { bitArrayToBase64, chachaDecrypt, chachaEncrypt } from '@/lib/api/crypto'
import { tokenToKey } from '@/lib/api/file'

export function encryptChatId(id: string, key: Uint8Array | null): string {
  return key ? bitArrayToBase64(chachaEncrypt(key, id)) : ''
}

export function decryptChatId(rawId: string, key: Uint8Array | null): string {
  if (!rawId || !key) return 'peer:local'
  try {
    const bits = tokenToKey(rawId)
    const decrypted = chachaDecrypt(key, bits)
    if (decrypted.startsWith('peer:') || decrypted.startsWith('channel:')) return decrypted
  } catch {
    // ignore malformed id
  }
  return 'peer:local'
}
