import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp, h, provide, proxyRefs, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { xchacha20poly1305 } from '@noble/ciphers/chacha'
import MediaListItem from '@/components/media/MediaListItem.vue'
import { mediaCatalogKey, mediaSelectionKey, type MediaItem } from '@/hooks/media-item'
import { useSelectable } from '@/hooks/list'
import { DataType } from '@/lib/data'
import ListItemPhone from '@/components/base/ListItemPhone.vue'
import { getFileId, getFileUrl } from '@/lib/api/file'

const state = vi.hoisted(() => ({ local: true }))
const key = new Uint8Array(32).fill(7)
const owner = '706c6169-e2eb-85ac-b78e-a2754bf184e8'
vi.mock('@/lib/api/api', () => ({
  getApiHeaders: () => ({ 'c-id': '706c6169-e2eb-85ac-b78e-a2754bf184e8' }),
  getProxyUrl: (path: string) => 'http://localhost:8080' + path,
  getUrlToken: () => btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
}))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => __IS_TAURI__ && state.local }))
vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))
vi.mock('@/lib/download-dir', () => ({ downloadToDir: vi.fn(), downloadAs: vi.fn(), revealInFolder: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())

function resource(url: URL) {
  const id = url.searchParams.get('id')!
  const payload = Buffer.from(id.slice(id.lastIndexOf('.') + 1), 'base64url')
  return JSON.parse(new TextDecoder().decode(xchacha20poly1305(key, payload.subarray(0, 24),
    new TextEncoder().encode(['FS', 'c', owner].join('.'))).decrypt(payload.subarray(24))))
}

function renderListItem(dataType: DataType.IMAGE | DataType.VIDEO, item: MediaItem, isPhone: boolean) {
  const app = createSSRApp({
    setup() {
      provide(mediaSelectionKey, { selection: proxyRefs(useSelectable(ref([]))), view: vi.fn() })
      return () => h(MediaListItem, { item, index: 0 })
    },
  })
  app.provide('compactLayout', ref(isPhone))
  app.provide(mediaCatalogKey, { dataType, bucketsMap: ref({}), tags: ref([]), viewBucket: vi.fn() })
  for (const name of ['VCheckbox', 'FieldId', 'ItemTags', 'MediaItemActions']) app.component(name, () => null)
  app.component('ListItemPhone', ListItemPhone)
  app.directive('tooltip', {})
  return renderToString(app)
}

it.each([
  { native: true, local: true, type: 'MEDIA' },
  { native: true, local: false, type: 'MEDIA' },
  { native: false, local: true, type: 'MEDIA' },
])('renders scoped thumbnails while preserving normal file references ($native, $local)', async ({ native, local, type }) => {
  vi.stubGlobal('__IS_TAURI__', native)
  vi.stubGlobal('window', { fileIdMap: new Map() })
  vi.stubGlobal('localStorage', { getItem: () => null })
  state.local = local
  for (const [dataType, extension] of [[DataType.IMAGE, 'svg'], [DataType.IMAGE, 'png'], [DataType.VIDEO, 'mp4']] as const) {
    const item = { id: 'indexed-image', title: 'thumbnail', createdAt: '', ...(dataType === DataType.VIDEO ? { durationMs: 0 } : {}), path: `/fixtures/image.${extension}`, size: 355, updatedAt: '2026-01-01T00:00:00Z', tags: [], bucketId: 'bucket', fileId: '' }
    item.fileId = getFileId(key, item.path, item.id)
    for (const isPhone of [false, true]) {
      const html = await renderListItem(dataType, item, isPhone)
      expect(html).not.toContain('scale-down')
      const url = new URL(html.match(/<img[^>]*\ssrc="([^"]+)"/)![1]!.replaceAll('&amp;', '&'))
      expect(url.pathname).toBe('/fs')
      expect(url.searchParams.get('size')).toBe('SM')
      expect(url.searchParams.get('v')).toBe(item.updatedAt)
      expect(url.searchParams.get('action')).toBe('PREVIEW')
      expect(resource(url)).toEqual({ type, id: item.id })
      expect(resource(new URL(getFileUrl(item.fileId)))).toEqual({ type: 'MEDIA', id: item.id })
    }
  }
})

const listTitles = [
  { kind: 'image', dataType: DataType.IMAGE, extension: 'jpg' },
  { kind: 'video', dataType: DataType.VIDEO, extension: 'mp4' },
] as const

it.each(listTitles)('renders the backend $kind title rather than path basename in both layouts', async ({ dataType, extension }) => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('window', { fileIdMap: new Map() })
  vi.stubGlobal('localStorage', { getItem: () => null })
  const item = {
    id: 'synthetic', size: 0, createdAt: '', updatedAt: '2026-01-01T00:00:00Z',
    tags: [], bucketId: 'bucket', ...(dataType === DataType.VIDEO ? { durationMs: 1200 } : {}),
  }
  for (const isPhone of [false, true]) {
    for (const { path, title, expected } of [
      { path: 'ph://synthetic-asset/L0/001', title: `camera.${extension}`, expected: `camera.${extension}` },
      { path: 'ph://synthetic-asset/L0/001', title: '', expected: '' },
      { path: `/fixtures/camera.${extension}`, title: 'Album highlights', expected: 'Album highlights' },
      { path: `/fixtures/camera.${extension}`, title: '', expected: `camera.${extension}` },
    ]) {
      const html = await renderListItem(dataType, { ...item, path, title, fileId: getFileId(key, path, item.id) }, isPhone)
      expect(html.includes('00:01')).toBe(dataType === DataType.VIDEO)
      expect(html.includes('0 B')).toBe(dataType === DataType.VIDEO)
      const renderedTitle = html.replace(/<!--.*?-->/g, '').match(/<div class="title"[^>]*>(.*?)<\/div>/)?.[1]?.trim()
      expect(renderedTitle, `phone=${isPhone}, path=${path}, title=${title}`).toBe(expected)
    }
  }
})
