import { afterEach, expect, it, vi } from 'vitest'
import { appDownloadFileName, appListTitle } from '@/views/apps/hooks/useAppsActions'
import { ref } from 'vue'
import { xchacha20poly1305 } from '@noble/ciphers/chacha'
import { download } from '@/lib/api/file'
import { useDownload } from '@/hooks/files'

vi.mock('@noble/ciphers/webcrypto', () => ({ randomBytes: (length: number) => Uint8Array.from({ length }, (_, index) => index) }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@/plugins/i18n', () => ({ i18n: { global: { t: (key: string) => key } } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/browser-download-directory', () => ({ canPickDownloadDirectory: false, getActiveBrowserDownloadDirectory: vi.fn(async () => null), writeBrowserDownload: vi.fn() }))
const prepare = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/gql-client', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/gql-client')>(),
  bindGraphqlClient: () => prepare,
  getGraphqlContextKey: () => 'device',
}))
vi.mock('@/hooks/open-media', () => ({}))
vi.mock('@/lib/api/subscription-connection', () => ({}))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {} }))
vi.mock('@/lib/api/subscription-operations', () => ({}))

const clientId = '706c6169-0001-8000-8000-000000000011'
const key = new Uint8Array(32).fill(7)

function decryptResource(url: string) {
  const id = new URL(url, 'http://localhost').searchParams.get('id')!
  const payload = id.slice(id.lastIndexOf('.') + 1)
  const binary = Buffer.from(payload, 'base64url')
  const aad = new TextEncoder().encode('FS.c.' + clientId)
  return JSON.parse(new TextDecoder().decode(xchacha20poly1305(key, binary.subarray(0, 24), aad).decrypt(binary.subarray(24))))
}

function captureLinks() {
  const links: { href: string; download: string }[] = []
  const store = new Map<string, string>([['client_id', clientId]])
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('window', { location: { protocol: 'https:', host: 'phone.invalid', hostname: 'phone.invalid', origin: 'https://phone.invalid' } })
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
  vi.stubGlobal('__APP_VERSION__', '')
  vi.stubGlobal('document', {
    createElement: () => ({ download: '', href: '', click() { links.push({ href: this.href, download: this.download }) } }),
    body: { appendChild: () => {}, removeChild: () => {} },
  })
  return links
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('puts the app download name inside the encrypted resource so the server names the APK (#400)', async () => {
  const links = captureLinks()
  vi.useFakeTimers()
  const { downloadEach } = useDownload(ref(key))
  // Apps list entry as built by useAppsActions: the on-disk path ends in base.apk.
  await downloadEach([{ path: '/data/app/~~abc/com.tencent.mm-xyz/base.apk', size: 1, fileName: '微信-com.tencent.mm.apk' }], 'apps')
  expect(links).toHaveLength(1)
  const url = new URL(links[0].href, 'http://localhost')
  expect(url.pathname.endsWith('/fs')).toBe(true)
  expect([...url.searchParams.keys()].sort()).toEqual(['action', 'id'])
  expect(url.searchParams.get('action')).toBe('DOWNLOAD')
  expect(url.searchParams.get('id')!.startsWith('c.' + clientId + '.')).toBe(true)
  expect(decryptResource(links[0].href)).toEqual({ type: 'FILE', id: '/data/app/~~abc/com.tencent.mm-xyz/base.apk', name: '微信-com.tencent.mm.apk' })
  expect(links[0].download).toBe('微信-com.tencent.mm.apk')
})

it('carries a custom directory zip name and leaves unnamed downloads unchanged', async () => {
  const links = captureLinks()
  vi.useFakeTimers()
  const { downloadDir, downloadFile } = useDownload(ref(key))
  prepare.mockResolvedValueOnce({ data: { createZip: { id: 'task', status: 'DONE', completedPaths: [], error: '' } } })
  await downloadDir('/storage/DCIM/Camera', 'Pictures.zip')
  await downloadFile('/storage/DCIM/a.jpg')
  expect(prepare).toHaveBeenCalledWith(expect.any(String), { paths: ['/storage/DCIM/Camera'], target: 'cache://archives/' })
  expect(links[0].download).toBe('Pictures.zip')
  expect(decryptResource(links[0].href)).toEqual({ type: 'FILE', id: 'cache://archives/task.zip' })
  expect(decryptResource(links[1].href)).toEqual({ type: 'FILE', id: '/storage/DCIM/a.jpg' })
})

it('does not alter zip or blob download URLs', () => {
  const links = captureLinks()
  download('/zip/files?id=abc', 'files.zip')
  download('blob:recording', 'recording.webm')
  expect(links.map(link => link.href)).toEqual(['/zip/files?id=abc', 'blob:recording'])
})

it.each([
  [{ name: 'Chrome', id: 'com.android.chrome', version: '131.0.6778.135' }, 'Chrome-com.android.chrome-131.0.6778.135.apk'],
  [{ name: '微信', id: 'com.tencent.mm', version: '8.0.54' }, '微信-com.tencent.mm-8.0.54.apk'],
  [{ name: 'Google Play Services', id: 'com.google.android.gms', version: '24.45.33 (190400-698340982)' }, 'GooglePlayServices-com.google.android.gms-24.45.33(190400-698340982).apk'],
  [{ name: 'No Version', id: 'com.example.noversion', version: '' }, 'NoVersion-com.example.noversion.apk'],
  [{ name: 'Odd/Name\\x', id: 'com.example.odd', version: '1.0/beta' }, 'OddNamex-com.example.odd-1.0beta.apk'],
])('names an app download with its version (#400): %o', (item, expected) => {
  expect(appDownloadFileName(item)).toBe(expected)
})

it('carries the versioned app name inside the encrypted download resource (#400)', async () => {
  const links = captureLinks()
  vi.useFakeTimers()
  const { downloadEach } = useDownload(ref(key))
  const fileName = appDownloadFileName({ name: 'Chrome', id: 'com.android.chrome', version: '131.0.6778.135' })
  await downloadEach([{ path: '/data/app/~~abc/com.android.chrome-xyz/base.apk', size: 1, fileName }], 'apps')
  expect(links).toHaveLength(1)
  expect(decryptResource(links[0].href)).toEqual({ type: 'FILE', id: '/data/app/~~abc/com.android.chrome-xyz/base.apk', name: 'Chrome-com.android.chrome-131.0.6778.135.apk' })
  expect(links[0].download).toBe('Chrome-com.android.chrome-131.0.6778.135.apk')
})

it.each([
  ['   ', 'NoVersion-com.example.noversion.apk'],
  [null, 'NoVersion-com.example.noversion.apk'],
  [undefined, 'NoVersion-com.example.noversion.apk'],
])('omits the version segment when the version is %o (#400)', (version, expected) => {
  expect(appDownloadFileName({ name: 'No Version', id: 'com.example.noversion', version } as never)).toBe(expected)
})

it.each([
  [{ name: 'Chrome', version: '131.0.6778.135' }, 'Chrome (131.0.6778.135)'],
  [{ name: 'com.ismartcoding.plain.acceptance.test', version: '' }, 'com.ismartcoding.plain.acceptance.test'],
  [{ name: 'com.ismartcoding.plain.acceptance.test', version: '  ' }, 'com.ismartcoding.plain.acceptance.test'],
  [{ name: 'com.ismartcoding.plain.acceptance.test', version: undefined }, 'com.ismartcoding.plain.acceptance.test'],
])('shows the version in parentheses only when present: %o', (item, expected) => {
  expect(appListTitle(item as never)).toBe(expected)
})
