import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it.each([-3600000, 3600000])('timestamps GraphQL requests with server time when the browser clock differs by %i ms', async (skew) => {
  const serverTime = 1793836800123
  vi.stubGlobal('__SERVER_TIME__', serverTime)
  const now = vi.spyOn(Date, 'now').mockReturnValue(serverTime + skew)
  // The web client reads the injected time once at module load.
  const { graphqlRequestPayload } = await import('@/lib/api/graphql-request')
  const { generateRecordId } = await import('@/lib/record-id')
  now.mockReturnValue(serverTime + skew + 5000)

  const timestamp = (id: string) => Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16)
  const { requestId } = JSON.parse(graphqlRequestPayload('query { __typename }'))
  expect(timestamp(requestId)).toBe(serverTime + 5000)
  expect(timestamp(generateRecordId())).toBe(serverTime + skew + 5000)
})
