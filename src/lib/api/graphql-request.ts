import { generateRecordId } from '../record-id'
import { getSyncedTimestamp } from './time-sync'

export function graphqlRequestPayload(query: string, variables?: Record<string, any>): string {
  return JSON.stringify({ requestId: generateRecordId(getSyncedTimestamp()), query, variables })
}
