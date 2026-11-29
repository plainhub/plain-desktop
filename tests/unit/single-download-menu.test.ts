import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import DownloadButton from '@/components/DownloadButton.vue'
import LightboxHeader from '@/components/lightbox/LightboxHeader.vue'
import TransferDropdown from '@/components/TransferDropdown.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/desktop-download-directories', () => ({
  desktopDirectories: ref(['/fixtures/first', '/fixtures/second']),
  readDesktopDirectories: vi.fn(),
  selectDesktopDirectory: (path: string) => { selected(path) },
}))
const selected = vi.fn()
clientTemplate(DownloadButton, 'src/components/DownloadButton.vue')
clientTemplate(TransferDropdown, 'src/components/TransferDropdown.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
clientTemplate(LightboxHeader, 'src/components/lightbox/LightboxHeader.vue')
afterEach(() => vi.unstubAllGlobals())

it.each(['toolbar', 'lightbox'])('lets %s choose a destination before dispatching a single download', async entry => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  selected.mockClear()
  const download = vi.fn()
  const { root, portal, unmount } = renderView(entry === 'lightbox' ? LightboxHeader : DownloadButton, entry === 'lightbox' ? { current: { name: 'fixture.jpg' }, onDownload: download } : { single: true, onDownload: download },
    { DownloadButton, VDropdown, VIconButton: { render: () => h('button') } }, element => Object.assign(element, {
      focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 40, right: 40, width: 40 }),
    }))
  const find = (label: string) => nodes(portal).find(n => n.tag === 'button' && content(n).includes(label))
  try {
    const trigger = nodes(root).find(n => n.tag === 'button' && n.props['aria-label'] === 'download')!
    click(trigger)
    click(trigger.parent!)
    await flush()
    expect(download).not.toHaveBeenCalled()
    expect(find('download_as_zip')).toBeUndefined()
    click(find('save_to')!)
    await flush()
    click(find('/fixtures/second')!)
    await flush()
    expect(selected).toHaveBeenCalledExactlyOnceWith('/fixtures/second')
    click(find('download')!)
    await flush()
    expect(download).toHaveBeenCalledOnce()
  } finally { unmount() }
})
