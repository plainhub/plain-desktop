import { beforeEach, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  native: vi.fn(),
  directory: vi.fn(),
  proxy: vi.fn(),
  write: vi.fn(),
  invoke: vi.fn(),
  reference: vi.fn(),
  scope: vi.fn(),
  local: true,
  peer: '706c6169-8ed4-8fb1-b534-79c532096b42',
}))

vi.mock('@/lib/api/native-client', () => ({ nativeGraphql: fixture.native, nativeViewScope: fixture.scope }))
vi.mock('@/lib/device/client-id', () => ({ getRemoteClientId: () => fixture.peer }))
vi.mock('@/hooks/native-resource-url', () => ({
  isNativeResourceUrl: (url: string) => /^(plain-resource:\/\/file\/|https?:\/\/plain-resource\.file\/)/.test(url),
  nativeResourceReference: fixture.reference,
}))
vi.mock('@/lib/api/api', () => ({ getProxyUrl: fixture.proxy }))
vi.mock('@tauri-apps/api/core', async () => ({ invoke: fixture.invoke, ...await import('../helpers/download-channel') }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => fixture.local }))
vi.mock('@tauri-apps/api/path', () => ({ downloadDir: fixture.directory }))
vi.mock('@/lib/tauri-plugins', () => ({ revealItemInDir: vi.fn() }))

vi.mock('@/lib/desktop-download-directories', () => ({ readDesktopDirectories: async () => [await fixture.directory()] }))

import { downloadToDir, downloadAs, saveBlobToDir } from '../../src/lib/download-dir'

beforeEach(() => {
  vi.resetAllMocks()
  fixture.local = true
  fixture.peer = '706c6169-8ed4-8fb1-b534-79c532096b42'
  fixture.scope.mockResolvedValue('document')
  fixture.reference.mockReturnValue({ path: 'fid:owned-image', target: { kind: 'LOCAL' } })
  fixture.directory.mockResolvedValue('/downloads')
  fixture.proxy.mockImplementation((path: string) => `http://localhost:3210${path}`)
})

it('uses the local shared Rust copy and returns its actual collision-safe path without JS file IO', async () => {
  fixture.native.mockResolvedValue({ data: { copyFileToDirectory: '/downloads/report (1).txt' } })
  const fetch = vi.spyOn(globalThis, 'fetch')
  try {
    expect(await downloadToDir('https://device.invalid/fs?id=encrypted%2Bvalue&action=DOWNLOAD', 'report.txt'))
      .toBe('/downloads/report (1).txt')
    expect(fixture.proxy).toHaveBeenCalledWith('/fs?id=encrypted%2Bvalue&action=DOWNLOAD')
    expect(fixture.native).toHaveBeenCalledTimes(1)
    expect(fixture.native.mock.calls[0][0].variables).toEqual({
      source: 'http://localhost:3210/fs?id=encrypted%2Bvalue&action=DOWNLOAD',
      directory: '/downloads',
      name: 'report.txt',
    })
    expect(fixture.native.mock.calls[0][1]).toBeGreaterThan(30_000)
    expect(fetch).not.toHaveBeenCalled()
    expect(fixture.write).not.toHaveBeenCalled()
  } finally {
    fetch.mockRestore()
  }
})

it('captures the selected device resource before waiting for the OS Downloads directory', async () => {
  let selected = '706c6169-ad60-8a39-b7a6-1b4606a323c1'
  fixture.proxy.mockImplementation((path: string) => `http://localhost:3210/${selected}${path}`)
  let resolve!: (directory: string) => void
  let requested!: () => void
  const ready = new Promise<void>((done) => { requested = done })
  fixture.directory.mockImplementation(() => new Promise<string>((done) => { resolve = done; requested() }))
  fixture.native.mockResolvedValue({ data: { copyFileToDirectory: '/downloads/file.txt' } })
  const download = downloadToDir('https://device.invalid/fs?id=source', 'file.txt')
  await ready
  selected = '706c6169-a60b-8d45-b5e2-8d95a2b44a95'
  resolve('/downloads')
  await download
  expect(fixture.native.mock.calls[0][0].variables.source).toBe('http://localhost:3210/706c6169-ad60-8a39-b7a6-1b4606a323c1/fs?id=source')
})

it('does not report a saved path when Rust refuses or produces no file', async () => {
  for (const response of [
    { errors: [{ message: 'Transfer failed' }] },
    {},
    { data: { copyFileToDirectory: null } },
    { data: { copyFileToDirectory: '' } },
    { data: { copyFileToDirectory: 42 } },
  ]) {
    fixture.native.mockResolvedValueOnce(response)
    await expect(downloadToDir('https://device.invalid/fs?id=source', 'file.txt')).rejects.toThrow()
  }
  expect(fixture.write).not.toHaveBeenCalled()
})


it.each(['plain-resource://file/owned-handle', 'http://plain-resource.file/owned-handle'])('exports the target-bound original reference for %s without JS file IO', async (url) => {
  fixture.invoke.mockImplementation((_, { channel }) => channel.onmessage({ index: 0, kind: 'saved', path: '/downloads/image.png' }))
  const fetch = vi.spyOn(globalThis, 'fetch')
  try {
    expect(await downloadToDir(url, 'image.png', 'fid:owned-image')).toBe('/downloads/image.png')
    expect(fixture.invoke).toHaveBeenCalledExactlyOnceWith('native_resource_download', {
      files: [{ path: 'fid:owned-image', name: 'image.png' }], target: { kind: 'LOCAL' }, scope: 'document', directory: '/downloads', channel: expect.any(Object),
    })
    expect(fixture.proxy).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(fixture.write).not.toHaveBeenCalled()
    expect(fixture.native).not.toHaveBeenCalled()
  } finally { fetch.mockRestore() }
})

it('rejects an expired native handle instead of guessing its source from an opaque URL', async () => {
  fixture.reference.mockImplementation(() => { throw new Error('Native resource is no longer available') })
  await expect(downloadToDir('plain-resource://file/expired', 'file.png', 'fid:guessed')).rejects.toThrow('no longer available')
  await expect(downloadAs({ path: 'plain-resource://file/expired', target: { kind: 'LOCAL' } }, 'file.png')).rejects.toThrow('no longer available')
  expect(fixture.invoke).not.toHaveBeenCalled()
  expect(fixture.directory).not.toHaveBeenCalled()
})

it('uses the native save dialog with the captured original target', async () => {
  fixture.reference.mockReturnValue({ path: '/peer/image.png', target: { kind: 'PEER', peerId: '706c6169-e3ca-893f-84cc-51e42fb93a9c' } })
  fixture.invoke.mockResolvedValue('/saved/image.png')
  expect(await downloadAs({ path: 'http://plain-resource.file/opaque', target: { kind: 'LOCAL' } }, 'image.png')).toBe('/saved/image.png')
  expect(fixture.invoke).toHaveBeenCalledExactlyOnceWith('native_resource_save_as', {
    path: '/peer/image.png', target: { kind: 'PEER', peerId: '706c6169-e3ca-893f-84cc-51e42fb93a9c' }, scope: 'document', name: 'image.png',
  })
  expect(fixture.proxy).not.toHaveBeenCalled()
  expect(fixture.native).not.toHaveBeenCalled()
})

it('downloads large original references through Rust even when their preview is still HTTP', async () => {
  fixture.local = false
  fixture.invoke.mockImplementation((_, { channel }) => channel.onmessage({ index: 0, kind: 'saved', path: '/downloads/large.mp4' }))
  expect(await downloadToDir('https://device.invalid/fs?id=large', 'large.mp4', { path: '/peer/large.mp4', target: { kind: 'PEER', peerId: '706c6169-8ed4-8fb1-b534-79c532096b42' } })).toBe('/downloads/large.mp4')
  expect(fixture.invoke).toHaveBeenCalledExactlyOnceWith('native_resource_download', {
    files: [{ path: '/peer/large.mp4', name: 'large.mp4' }], target: { kind: 'PEER', peerId: '706c6169-8ed4-8fb1-b534-79c532096b42' }, scope: 'document', directory: '/downloads', channel: expect.any(Object),
  })
  expect(fixture.proxy).not.toHaveBeenCalled()
  expect(fixture.write).not.toHaveBeenCalled()
})


it('never guesses a target for an HTTP resource from a cross-device search path', async () => {
  fixture.native.mockResolvedValue({ data: { copyFileToDirectory: '/downloads/image.png' } })
  expect(await downloadToDir('https://device.invalid/fs?id=other-device', 'image.png', '/same/path/on/different/devices.png')).toBe('/downloads/image.png')
  expect(fixture.invoke).not.toHaveBeenCalled()
  expect(fixture.native.mock.calls[0][0].variables.source).toBe('http://localhost:3210/fs?id=other-device')
})

it('saves local camera media via the scoped backend command without overwriting existing files', async () => {
  const blob = new Blob(['abc'])
  fixture.invoke.mockResolvedValueOnce('/downloads/camera.jpg')
  expect(await saveBlobToDir(blob, 'camera.jpg')).toBe('/downloads/camera.jpg')
  expect(fixture.invoke).toHaveBeenCalledExactlyOnceWith('save_blob_to_download_dir', new Uint8Array([97, 98, 99]), {
    headers: { 'x-file-name': 'camera.jpg' },
  })
  expect(fixture.proxy).not.toHaveBeenCalled()
  expect(fixture.native).not.toHaveBeenCalled()
  for (const unsafeName of ['', '.', '..', '../camera.jpg', 'sub/camera.jpg', 'sub\\camera.jpg', 'bad\0.jpg']) {
    await expect(saveBlobToDir(blob, unsafeName)).rejects.toThrow()
  }
})

it('sends local files to Rust without fetching or opening them in the webview', async () => {
  fixture.invoke.mockResolvedValue('/saved/file')
  const reference = { path: '/local/file', target: { kind: 'LOCAL' as const } }
  expect(await downloadAs(reference, 'file')).toBe('/saved/file')
  expect(fixture.invoke).toHaveBeenCalledExactlyOnceWith('native_resource_save_as', { ...reference, scope: 'document', name: 'file' })
  expect(fixture.write).not.toHaveBeenCalled()
  expect(fixture.proxy).not.toHaveBeenCalled()
})
