import { AadPurpose } from './aad-purpose.generated'
import { xchacha20poly1305 } from '@noble/ciphers/chacha'
import { randomBytes } from '@noble/ciphers/webcrypto'
import { sha256 } from '@noble/hashes/sha2.js'

export function chachaEncrypt(key: Uint8Array, plaintext: string, aad?: Uint8Array): Uint8Array {
  return chachaEncryptBytes(key, new TextEncoder().encode(plaintext), aad)
}

/** Binary variant of chachaEncrypt for binary upstream frames (touch samples). */
export function chachaEncryptBytes(key: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): Uint8Array {
  const nonce = randomBytes(24)
  const key32 = new Uint8Array(32)
  key32.set(key.slice(0, 32))
  const cipher = xchacha20poly1305(key32, nonce, aad)
  const ciphertext = cipher.encrypt(plaintext)
  const result = new Uint8Array(nonce.length + ciphertext.length)
  result.set(nonce, 0)
  result.set(ciphertext, nonce.length)
  return result
}

export function chachaDecrypt(key: Uint8Array, data: Uint8Array, aad?: Uint8Array): string {
  return new TextDecoder().decode(chachaDecryptBytes(key, data, aad))
}

export function chachaDecryptBytes(key: Uint8Array, data: Uint8Array, aad?: Uint8Array): Uint8Array {
  const nonce = data.slice(0, 24)
  const ciphertext = data.slice(24)
  const key32 = new Uint8Array(32)
  key32.set(key.slice(0, 32))
  return xchacha20poly1305(key32, nonce, aad).decrypt(ciphertext)
}

export function httpRequestAad(endpoint: string): Uint8Array {
  return new TextEncoder().encode(`${AadPurpose.HttpRequest}.POST.${endpoint}`)
}

export function decryptGraphqlResponse(key: Uint8Array, request: Uint8Array, response: Uint8Array): string {
  const body = chachaDecryptBytes(key, response)
  const hash = sha256(request)
  if (body.length < 33 || body[0] !== 0 || !hash.every((byte, index) => body[index + 1] === byte)) {
    throw new Error('Invalid GraphQL response binding')
  }
  return new TextDecoder().decode(body.subarray(33))
}

export function bitArrayToBase64(arr: Uint8Array): string {
  return btoa(String.fromCharCode(...arr))
}

export interface InitResponse {
  remoteAccess: boolean
  httpsPort?: number
  signaturePublicKey: string
  opaquePublicKey?: string
  authenticated: boolean
  passwordRequired: boolean
}
