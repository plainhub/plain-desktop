import { ed25519 } from '@noble/curves/ed25519.js'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bitArrayToBase64 } from './crypto'

// ---- ECDH (P-256 / secp256r1) ----
// Uses @noble/curves pure-JS implementation — works without HTTPS (no crypto.subtle needed).
// Public keys are X9.63 uncompressed (65 bytes, 0x04 || X || Y) for Kotlin interop.

export interface ECDHKeyPair {
  secretKey: Uint8Array  // 32 bytes
  publicKey: Uint8Array  // 65 bytes, X9.63 uncompressed
}

export function generateECDHKeyPair(): ECDHKeyPair {
  const kp = p256.keygen()
  const publicKey = p256.getPublicKey(kp.secretKey, false) // uncompressed
  return { secretKey: kp.secretKey, publicKey }
}

export function computeECDHSharedKey(
  secretKey: Uint8Array,
  peerPublicKeyBytes: Uint8Array,
): string {
  const sharedSecret = p256.getSharedSecret(secretKey, peerPublicKeyBytes)
  // @noble returns the compressed point (0x02/0x03 prefix + X coordinate, 33 bytes).
  // Android `KeyAgreement.generateSecret` and iOS `SecKeyCopyKeyExchangeResult`
  // both return the bare 32-byte X coordinate. Drop the prefix to stay aligned.
  const xCoordinate = sharedSecret.slice(1)
  const hash = sha256(xCoordinate)
  return bitArrayToBase64(new Uint8Array(hash))
}

// ---- Ed25519 ----
// Uses @noble/curves pure-JS implementation — works without HTTPS.

export function verifyEd25519Signature(
  publicKeyBase64: string,
  data: string,
  signatureBase64: string,
): boolean {
  try {
    const pubBytes = Uint8Array.from(atob(publicKeyBase64), (c) => c.charCodeAt(0))
    const sigBytes = Uint8Array.from(atob(signatureBase64), (c) => c.charCodeAt(0))
    const dataBytes = new TextEncoder().encode(data)
    return ed25519.verify(sigBytes, dataBytes, pubBytes)
  } catch {
    return false
  }
}
