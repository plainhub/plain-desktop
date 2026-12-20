import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import DownloadButton from '@/components/DownloadButton.vue'
import TransferDropdown from '@/components/TransferDropdown.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('vue-router', () => ({ useRoute: () => ({ fullPath: '/files?path=%2Fphotos#details' }) }))
vi.mock('@/lib/api/api', () => ({ getApiBaseUrl: () => 'http://example.test:8080' }))
const app = { httpsPort: 0 }
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app }) }))
clientTemplate(DownloadButton, 'src/components/DownloadButton.vue')
clientTemplate(TransferDropdown, 'src/components/TransferDropdown.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
afterEach(() => vi.unstubAllGlobals())

it.each([9443, 0])('opens the HTTP download destination with HTTPS port %i', async port => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { protocol: 'http:' } }))
  app.httpsPort = port
  const { root, portal, unmount } = renderView(DownloadButton, { single: false }, {
    VDropdown, VIconButton: { render: () => h('button') },
  }, element => Object.assign(element, {
    focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 40, right: 40, width: 40 }),
  }))
  const find = (label: string) => nodes(portal).find(n => n.tag === 'button' && content(n).includes(label))
  try {
    const trigger = nodes(root).find(n => n.tag === 'button')!
    click(trigger)
    click(trigger.parent!)
    await flush()
    expect(find('save_to')).toBeDefined()
    click(find('save_to')!)
    await flush()
    expect(content(portal)).toContain('browser_default')
    expect(content(portal)).toContain('download_folder_requires_https')
    expect(find('choose_another_folder')).toBeUndefined()
    const link = nodes(portal).find(n => n.tag === 'a')
    if (port) {
      expect(link?.props.href).toBe('https://example.test:9443/files?path=%2Fphotos#details')
      expect(link?.props.rel).toBe('noreferrer')
      expect(content(portal)).toContain('http_security_certificate')
    } else {
      expect(link).toBeUndefined()
      expect(content(portal)).not.toContain('http_security_certificate')
    }
    click(find('save_to')!)
    await flush()
    expect(find('download_as_zip')).toBeDefined()
  } finally { unmount() }
})
