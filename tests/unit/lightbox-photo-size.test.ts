import { expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
vi.mock('@/lib/file', () => ({ isImage: () => true, isVideo: () => false }))
vi.mock('@/lib/api/file', () => ({ getFinalPath: (_dir: string, path: string) => path }))

import LightboxFileDetails from '@/components/lightbox/LightboxFileDetails.vue'

const renderSize = (path: string, size: number, fileInfo?: object) => {
  const app = createSSRApp(LightboxFileDetails, { current: { name: 'photo.jpg', path, size }, fileInfo })
  app.config.globalProperties.$t = (key: string) => key
  app.component('LightboxFileInfoItem', {
    props: ['label'],
    setup: (props, { slots }) => () => h('div', { 'data-label': props.label }, slots.default?.()),
  })
  return renderToString(app)
}

it.each([
  ['ph://photo/L0/001', 1234, '1.2 kB'],
  ['/photos/photo.jpg', 2345, '2.3 kB'],
])('shows the correct file size for %s (%i bytes)', async (path, size, expected) => {
  const html = await renderSize(path, size)
  expect(html.replace(/<!--.*?-->/g, '')).toMatch(new RegExp(`data-label="file_size"[^>]*>\\s*${expected.replace('.', '\\.')}\\s*(?:<!--v-if-->)?</div>`))
})

it.each(['ph://photo/L0/001', '/photos/empty.jpg'])('does not show a zero-byte size tag for %s', async (path) => {
  const html = await renderSize(path, 0)
  expect(html).not.toContain('data-label="file_size"')
  expect(html).not.toContain('—')
})

it('keeps the resolution visible when the size tag is hidden', async () => {
  const html = await renderSize('ph://photo/L0/001', 0, { data: { width: 640, height: 480 } })
  expect(html).not.toContain('data-label="file_size"')
  expect(html).toContain('640 x 480')
})
