import { readFileSync } from 'node:fs'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { h, reactive } from 'vue'
import { expect, it, vi } from 'vitest'
import LightboxHeader from '@/components/lightbox/LightboxHeader.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import toast from '@/components/toaster'
import * as native from '@/lib/api/native-invoke'
import { click, clientTemplate, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/components/toaster', () => ({ default: vi.fn(), toastWithAction: vi.fn() }))

const controls = { DownloadButton: () => null, VIconButton, VCircularProgress: () => h('span') }
const filename = 'src/components/lightbox/LightboxHeader.vue'
clientTemplate(LightboxHeader, filename)
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')

it('uses the shared circular icon button sizing for the sidebar toggle', () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const view = renderView(LightboxHeader, { current: { name: 'fixture.mp4' } }, controls)
  try {
    const toggle = nodes(view.root).find(node => node.props.class?.includes('info-btn'))
    expect(toggle?.tag).toBe('button')
    expect(toggle?.props.class).toContain('btn-icon')
    const { descriptor } = parse(readFileSync(new URL('../../' + filename, import.meta.url), 'utf8'))
    const { code, errors } = compileStyle({ filename, id: 'header', source: descriptor.styles[0]!.content, preprocessLang: 'scss' })
    expect(errors).toEqual([])
    for (const rule of code.matchAll(/\.toolbar \.info-btn\s*\{([^}]*)\}/g)) {
      expect(rule[1]).not.toMatch(/(?:width|height|flex-basis):/)
    }
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it.each([
  { popup: false, readOnly: false }, { popup: true, readOnly: false },
  { popup: false, readOnly: true }, { popup: true, readOnly: true },
])('reveals the current local file (popup=$popup, readOnly=$readOnly)', async ({ popup, readOnly }) => {
  vi.stubGlobal('__IS_TAURI__', true)
  const invoke = vi.spyOn(native, 'invoke').mockResolvedValueOnce(['/fixture/movie.mp4']).mockResolvedValueOnce(undefined)
  const current = reactive({ name: 'photo.png', path: '/fixture/photo.png' })
  const view = renderView(LightboxHeader, { current, popup, readOnly }, controls)
  const button = () => nodes(view.root).find(node => node.props['aria-label'] === 'show_in_finder')
  try {
    expect(button()).toBeDefined()
    expect(invoke).not.toHaveBeenCalled()
    Object.assign(current, { remote: true })
    await flush()
    expect(button()).toBeUndefined()
    Object.assign(current, { remote: false })
    Object.assign(current, { name: 'movie.mp4', path: 'fid:movie.mp4', isFromChat: true })
    await flush()
    click(button()!)
    await flush()
    expect(invoke.mock.calls).toEqual([
      ['native_file_paths', { paths: ['fid:movie.mp4'] }],
      ['reveal_file', { path: '/fixture/movie.mp4' }],
    ])
    for (const path of ['', 'fsid:movie.mp4', '/archive.zip!zip!/movie.mp4', 'https://example.invalid/movie.mp4', 'blob:fixture']) {
      current.path = path
      await flush()
      expect(button(), path).toBeUndefined()
    }
    expect(invoke).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
    invoke.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('reports an unresolved attachment without asking the OS to reveal it', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  const invoke = vi.spyOn(native, 'invoke').mockResolvedValueOnce([null])
  const current = { name: 'missing.png', path: 'fid:missing.png' }
  const view = renderView(LightboxHeader, { current }, controls)
  try {
    click(nodes(view.root).find(node => node.props['aria-label'] === 'show_in_finder')!)
    await flush()
    expect(invoke.mock.calls).toEqual([['native_file_paths', { paths: [current.path] }]])
    expect(toast).toHaveBeenCalledWith('failed_to_load_file', 'error')
  } finally {
    view.unmount()
    invoke.mockRestore()
    vi.unstubAllGlobals()
  }
})
