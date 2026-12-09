import { AccessErrorCode } from '@/lib/api/access-error-code'
import { GqlError, type GraphqlFailure } from '@/lib/api/gql-error'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { openSubscriptionConnection, type SubscriptionConnection } from '@/lib/api/subscription-connection'
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/strutil'

const terminalGQL = `subscription terminal($cols: Int!, $rows: Int!) { terminal(cols: $cols, rows: $rows) { type id data exitCode cols rows } }`
const terminalInputGQL = `mutation terminalInput($id: ID!, $data: String!) { terminalInput(id: $id, data: $data) }`
const terminalResizeGQL = `mutation terminalResize($id: ID!, $cols: Int!, $rows: Int!) { terminalResize(id: $id, cols: $cols, rows: $rows) }`

const CHUNK_BYTES = 8192
const PENDING_BYTES = 64 * 1024
const PENDING_ITEMS = 128
const OPERATION_ID = 'terminal'

type Dimensions = { cols: number; rows: number }
type TerminalMessage = {
  id?: string
  type?: string
  payload?: GraphqlFailure[] | { errors?: GraphqlFailure[]; data?: GqlResultType<'terminalGQL'> }
}
type Work = { type: 'input'; bytes: Uint8Array<ArrayBuffer> } | { type: 'resize'; dimensions: Dimensions }
type Close = { type: 'exited'; code?: number } | { type: 'disconnected' } | { type: 'denied' }

export interface TerminalCallbacks {
  opened(dimensions: Dimensions): void
  resized(dimensions: Dimensions): void
  replayed(): void
  output(bytes: Uint8Array): void
  ended(reason: Close): void
}

function isDenied(errors?: GraphqlFailure[]) {
  return errors?.some(error => error?.extensions?.code === AccessErrorCode.NoPermission) === true
}

function validDimension(size: number): boolean {
  return Number.isInteger(size) && size >= 1 && size <= 1000
}

export function openInteractiveTerminal(initial: Dimensions, callbacks: TerminalCallbacks) {
  if (!validDimension(initial.cols) || !validDimension(initial.rows)) throw new RangeError('Invalid terminal size')
  const request = bindGraphqlClient()
  const queue: Work[] = []
  let size: Dimensions | undefined
  let replayed = false
  let pendingBytes = 0
  let sending = false
  let active = true
  let subscribed = false
  let id: string | undefined
  let connection: SubscriptionConnection | undefined

  function close() {
    if (!active) return
    active = false
    id = undefined
    pendingBytes = 0
    queue.length = 0
    connection?.close()
    connection = undefined
  }

  function end(reason: Close = { type: 'disconnected' }) {
    if (!active) return
    close()
    callbacks.ended(reason)
  }

  async function sendPending() {
    if (!active || sending || !id) return
    const owner = id
    sending = true
    try {
      while (active && queue.length) {
        const next = queue.shift()!
        const result = next.type === 'input'
          ? await request<GqlResultType<'terminalInputGQL'>>(terminalInputGQL, { id: owner, data: arrayBufferToBase64(next.bytes.buffer) })
          : await request<GqlResultType<'terminalResizeGQL'>>(terminalResizeGQL, { id: owner, ...next.dimensions })
        if (!active) return
        const data = result.data
        const accepted = data && ('terminalInput' in data ? data.terminalInput : data.terminalResize)
        if (result.errors?.length || accepted !== true) {
          end(isDenied(result.errors) ? { type: 'denied' } : undefined)
          return
        }
        if (next.type === 'input') pendingBytes -= next.bytes.length
      }
    } catch (error) {
      end(error instanceof GqlError && error.code === AccessErrorCode.NoPermission ? { type: 'denied' } : undefined)
    } finally {
      sending = false
    }
  }

  function read(value: unknown) {
    if (!active || !value || typeof value !== 'object') return
    const message = value as TerminalMessage
    if (message.id !== OPERATION_ID) return
    const payload = Array.isArray(message.payload) ? undefined : message.payload
    const errors = Array.isArray(message.payload) ? message.payload : payload?.errors
    if (message.type !== 'next' || errors?.length) {
      end(isDenied(errors) ? { type: 'denied' } : undefined)
      return
    }
    const event = payload?.data?.terminal
    if (!event) return // Existing transport sends a subscription-ready frame without data.
    try {
      switch (event.type) {
        case 'OPENED':
        case 'RESIZED': {
          const { cols, rows } = event
          if (cols == null || rows == null || !validDimension(cols) || !validDimension(rows)) return end()
          const dimensions = { cols, rows }
          if (event.type === 'OPENED') {
            if (id || !event.id) return end()
            id = event.id
            size = dimensions
            callbacks.opened(dimensions)
          } else {
            if (!id) return end()
            if (!replayed) size = dimensions
            callbacks.resized(dimensions)
          }
          return
        }
        case 'REPLAYED':
          if (!id || replayed) return end()
          replayed = true
          callbacks.replayed()
          return
        case 'OUTPUT':
          if (!id || typeof event.data !== 'string') return end()
          if (event.data.length > Math.ceil(CHUNK_BYTES / 3) * 4) return end()
          const bytes = base64ToArrayBuffer(event.data)
          if (bytes.length > CHUNK_BYTES) return end()
          callbacks.output(bytes)
          return
        case 'EXITED':
          if (!id) return end()
          end({ type: 'exited', code: event.exitCode ?? undefined })
          return
        default: end()
      }
    } catch {
      end()
    }
  }

  try {
    connection = openSubscriptionConnection({
      opened() {
        if (!active || subscribed) return
        subscribed = true
        connection?.send({ type: 'subscribe', id: OPERATION_ID, payload: { query: terminalGQL, variables: initial } })
      },
      message: read,
      dropped: () => end(),
    })
  } catch {
    end()
  }

  return {
    write(bytes: Uint8Array): boolean {
      if (!active || !replayed || !id || !bytes.length) return false
      const chunks = Math.ceil(bytes.length / CHUNK_BYTES)
      if (pendingBytes + bytes.length > PENDING_BYTES || queue.length + chunks > PENDING_ITEMS) return false
      for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
        queue.push({ type: 'input', bytes: new Uint8Array(bytes.subarray(start, start + CHUNK_BYTES)) })
      }
      pendingBytes += bytes.length
      void sendPending()
      return true
    },
    resize(dimensions: Dimensions) {
      if (!active || !replayed || !validDimension(dimensions.cols) || !validDimension(dimensions.rows) ||
        (dimensions.cols === size?.cols && dimensions.rows === size.rows)) return
      const last = queue.at(-1)
      if (last?.type === 'resize') last.dimensions = dimensions
      else if (queue.length < PENDING_ITEMS) queue.push({ type: 'resize', dimensions })
      else return
      size = dimensions
      void sendPending()
    },
    close,
  }
}
