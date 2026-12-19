import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import DownloadButton from '@/components/DownloadButton.vue'
import LightboxHeader from '@/components/lightbox/LightboxHeader.vue'
import TransferDropdown from '@/components/TransferDropdown.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.hoisted(() => { Object.assign(globalThis, { isSecureContext: true, showDirectoryPicker: () => {} }) })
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

it('shows browser_default in the Web save-to submenu with checkmark toggle and no edit button', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('showDirectoryPicker', vi.fn())
  const github = { name: 'github', isSameEntry: async (other: any) => other?.name === 'github', requestPermission: async () => 'granted' }
  const photos = { name: 'photos', isSameEntry: async (other: any) => other?.name === 'photos', requestPermission: async () => 'granted' }
  let stored: unknown = [github, { handle: photos, label: 'Photos' }]
  let useDefault = false
  vi.stubGlobal('indexedDB', {
    open() {
      const request: any = {}
      queueMicrotask(() => {
        request.result = {
          createObjectStore() {},
          close() {},
          transaction() {
            const tx: any = {
              objectStore() {
                return {
                  get(key = 'favorites') {
                    const req: any = { result: key === 'useDefault' ? useDefault : stored }
                    queueMicrotask(() => tx.oncomplete?.())
                    return req
                  },
                  put(value: unknown, key = 'favorites') {
                    if (key === 'useDefault') useDefault = value as boolean
                    else stored = value
                    const req: any = {}
                    queueMicrotask(() => tx.oncomplete?.())
                    return req
                  },
                }
              },
            }
            return tx
          },
        }
        request.onsuccess?.()
      })
      return request
    },
  })

  const { root, portal, unmount } = renderView(DownloadButton, { single: true, onDownload: vi.fn() }, {
    VDropdown, VIconButton: { props: ['ariaLabel'], render(this: any) { return h('button', { 'aria-label': this.ariaLabel }, this.$slots.default?.()) } },
  }, element => Object.assign(element, {
    focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 40, right: 40, width: 40 }),
  }))
  const checked = (button: any) => nodes(button).some(n => n.tag === 'i-material-symbols:check-rounded')
  const find = (label: string) => nodes(portal).find(n => n.tag === 'button' && content(n).includes(label))
  try {
    const trigger = nodes(root).find(n => n.tag === 'button' && n.props['aria-label'] === 'download')!
    click(trigger)
    click(trigger.parent!)
    await flush()
    expect(content(find('save_to')!)).toContain('github')
    click(find('save_to')!)
    await flush()
    expect(find('browser_default')).toBeDefined()
    expect(checked(find('browser_default')!)).toBe(false)
    expect(checked(find('github')!)).toBe(true)
    expect(nodes(portal).some(n => n.props['aria-label'] === 'edit_folder_note')).toBe(true)
    expect(nodes(find('browser_default')!).some(n => n.tag.includes('edit'))).toBe(false)
    click(find('browser_default')!)
    await flush()
    expect(content(find('save_to')!)).toContain('browser_default')
    click(find('save_to')!)
    await flush()
    expect(checked(find('browser_default')!)).toBe(true)
    expect(checked(find('github')!)).toBe(false)
  } finally { unmount() }
})
