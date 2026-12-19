import { ResourcePurpose } from './aad-purpose.generated'
import { chachaDecrypt, chachaEncryptBytes } from './crypto'

export type Resource = { type: 'MEDIA' | 'APP_FILE' | 'FILE' | 'PACKAGE_ICON' | 'SHARED_FILE'; id: string; name?: string }
export type ResourceScope = { mode: 'c' | 's'; id: string }

export function resourcePrefix(scope: ResourceScope): string {
  return `${scope.mode}.${scope.id}.`
}

function resourceAad(scope: ResourceScope, purpose: ResourcePurpose): Uint8Array {
  return new TextEncoder().encode(`${purpose}.${scope.mode}.${scope.id}`)
}

export function encryptResourcePayload(key: Uint8Array, scope: ResourceScope, purpose: ResourcePurpose, plain: string): string {
  const owner = scope.id
  if (key.length !== 32 || !owner) throw new Error('Invalid resource credential')
  const aad = resourceAad(scope, purpose)
  const bytes = chachaEncryptBytes(key, new TextEncoder().encode(plain), aad)
  const payload = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const envelope = resourcePrefix(scope) + payload
  if (new TextEncoder().encode(owner).length > 4096 || new TextEncoder().encode(envelope).length > 32768) throw new Error('Resource URL too long')
  return envelope
}

export function resourceId(key: Uint8Array, scope: ResourceScope, resource: Resource): string {
  if (!resource.id || (scope.mode === 's') !== (resource.type === 'SHARED_FILE')) throw new Error('Invalid resource scope')
  return encryptResourcePayload(key, scope, ResourcePurpose.Fs, JSON.stringify(resource))
}

export function filePathFromResourceId(key: Uint8Array, envelope: string): string {
  const separator = envelope.lastIndexOf('.')
  const mode = envelope.slice(0, 1)
  const owner = envelope.slice(2, separator)
  if (envelope[1] !== '.' || mode !== 'c') throw new Error('Invalid file resource scope')
  return decryptResourceId(key, { mode, id: owner }, envelope.slice(separator + 1), 'FILE')
}

export function decryptResourceId(key: Uint8Array, scope: ResourceScope, payload: string, type: 'FILE' | 'MEDIA'): string {
  if (key.length !== 32 || !scope.id) throw new Error('Invalid file resource scope')
  if (!/^[\w-]+$/.test(payload)) throw new Error('Invalid resource payload')
  const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
  const aad = resourceAad(scope, ResourcePurpose.Fs)
  const resource = JSON.parse(chachaDecrypt(key, bytes, aad)) as Resource
  if (resource.type !== type || typeof resource.id !== 'string' || !resource.id) throw new Error(type === 'FILE' ? 'File resource required' : 'Media resource required')
  return resource.id
}
