import { readFileSync } from 'node:fs'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { h } from 'vue'
import { expect, it, vi } from 'vitest'
import LightboxHeader from '@/components/lightbox/LightboxHeader.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

const filename = 'src/components/lightbox/LightboxHeader.vue'
clientTemplate(LightboxHeader, filename)
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')

it('uses the shared circular icon button sizing for the sidebar toggle', () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const view = renderView(LightboxHeader, { current: { name: 'fixture.mp4' } }, { DownloadButton: () => null, VIconButton, VCircularProgress: () => h('span') })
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
