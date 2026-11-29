import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import BulkDownloadButton from '@/components/BulkDownloadButton.vue'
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
clientTemplate(BulkDownloadButton, 'src/components/BulkDownloadButton.vue')
clientTemplate(TransferDropdown, 'src/components/TransferDropdown.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
afterEach(() => vi.unstubAllGlobals())

it('lets a single selection choose a destination before dispatching its download', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  const download = vi.fn()
  const { root, portal, unmount } = renderView(BulkDownloadButton, { single: true, onDownload: download },
    { VDropdown, VIconButton: { render: () => h('button') } }, element => Object.assign(element, {
      focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 40, right: 40, width: 40 }),
    }))
  const find = (label: string) => nodes(portal).find(n => n.tag === 'button' && content(n).includes(label))
  try {
    const trigger = nodes(root).find(n => n.tag === 'button')!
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
