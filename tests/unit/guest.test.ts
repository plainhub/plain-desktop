import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
const request = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/http', () => ({ httpRequest: request }))
vi.mock('@/lib/api/api', () => ({ getApiBaseUrl: () => 'https://example.test', getProxyUrl: (url: string) => url }))
vi.mock('@/lib/api/crypto', async original => ({
  ...(await original<typeof import('@/lib/api/crypto')>()),
  chachaEncrypt: () => new Uint8Array(),
  decryptGraphqlResponse: vi.fn(),

  arrayBufferToBitArray: vi.fn(),
  bitArrayToUint8Array: (value: Uint8Array) => value,
  bitArrayToBase64: vi.fn(),
}))

import { guestFetch, type SharedInfo } from '@/lib/api/guest'
import { decryptGraphqlResponse } from '@/lib/api/crypto'
import { useShareData } from '@/views/share/hooks/useShareData'

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('window', { __PLAIN_LOG__: false })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('retains the abort cause when reporting a guest request timeout', async () => {
  const cause = new DOMException('Aborted', 'AbortError')
  request.mockRejectedValue(cause)
  await expect(guestFetch('share', new Uint8Array(32), '{ sharedInfo { name } }')).rejects.toMatchObject({
    message: 'CONNECTION_TIMEOUT', cause,
  })
  expect(vi.getTimerCount()).toBe(0)
})

it('preserves other guest request errors and clears the timer', async () => {
  const error = new Error('network_failure')
  request.mockRejectedValue(error)
  await expect(guestFetch('share', new Uint8Array(32), '{ sharedInfo { name } }')).rejects.toBe(error)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['', '%%invalid%%', btoa('x'.repeat(31)), btoa('x'.repeat(33))])('rejects a malformed share token before any request (%s)', async token => {
  const share = useShareData(ref('owned-share'), ref(token))
  await expect(share.load('')).resolves.toBeUndefined()
  expect(share.state.value).toBe('error')
  expect(share.errorCode.value).toBe('invalid_link')
  expect(share.entries.value).toEqual([])
  expect(request).not.toHaveBeenCalled()
})

it.each([[401, 'UNAUTHORIZED'], [403, 'FORBIDDEN']] as const)('preserves the HTTP %i share error and uses its translated title and tip', async (status, code) => {
  request.mockResolvedValue(new Response('', { status }))
  const share = useShareData(ref('owned-share'), ref(btoa('x'.repeat(32))))
  await share.load('')
  expect(share.state.value).toBe('error')
  expect(share.errorCode.value).toBe(code)
  expect(share.errorTitle.value).toBe(`share_error_${code.toLowerCase()}_title`)
  expect(share.errorTip.value).toBe(`share_error_${code.toLowerCase()}_tip`)
  expect(share.entries.value).toEqual([])
  expect(request).toHaveBeenCalledTimes(1)
})

it.each(['2026-11-12T08:09:10.123Z', null])('preserves nullable RFC3339 share expiry (%s)', async expiresAt => {
  const info: SharedInfo = { name: 'Fixture', readOnly: true, requiresPassword: false, expiresAt, urlToken: 'fixture', entries: [] }
  request.mockResolvedValue(new Response(new Uint8Array(40)))
  vi.mocked(decryptGraphqlResponse).mockReturnValue(JSON.stringify({ data: { sharedInfo: info } }))
  const result = await guestFetch<{ sharedInfo: SharedInfo }>('share', new Uint8Array(32), '{ sharedInfo { expiresAt } }')
  expect(result.data.sharedInfo.expiresAt).toBe(expiresAt)
})
