import { mockIPC } from '@tauri-apps/api/mocks'
import { createApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import labels from '@/locales/en-US'
import '@/styles/main.scss'

const entries = Array.from({ length: 40 }, (_, index) => ({ path: `/Folder ${index + 1}`, isDir: true, isSystem: false }))
const volumes = [{ id: 'root', name: 'Main drive', mountPoint: '/' }, ...entries.map(({ path }) => ({ id: path, name: path.slice(1), mountPoint: path }))]
Object.assign(graphqlSubscriptions, {
  subscribe(_field: string, next: (value: typeof volumes) => void) { next(volumes); return () => {} },
})
mockIPC((command, args) => {
  if (command === 'native_view_scope') return 'directory-picker-test'
  if (command === 'native_graphql') {
    const query = (args as { body: { query: string } }).body.query
    return { data: query.includes('prefs(') ? { prefs: {} } : { files: entries } }
  }
  throw new Error(`Unexpected command: ${command}`)
})
createApp({ render: () => h(DirectoryPickerModal) })
  .use(createI18n({ legacy: false, locale: 'en-US', messages: { 'en-US': labels } })).mount('#app')

const modal = document.querySelector<HTMLElement>('.v-modal-container')!
const body = modal.querySelector<HTMLElement>('.v-modal-body')!
const sidebar = body.querySelector<HTMLElement>('.browser-sidebar')!
const main = body.querySelector<HTMLElement>('.browser-main')!
const list = main.querySelector<HTMLElement>('.list')!
const footer = modal.querySelector<HTMLElement>('.v-modal-actions')!
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
for (let i = 0; i < 60 && list.querySelectorAll('li').length < entries.length; i++) await frame()
const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message) }
try {
  assert(main.querySelectorAll('li').length >= entries.length, 'fixture folders did not load')
  if (matchMedia('(min-width: 704px)').matches) {
    assert(sidebar.offsetTop === main.offsetTop && sidebar.clientHeight === main.clientHeight, 'panes must line up at the top and bottom')
    assert(body.scrollHeight === body.clientHeight, 'modal body must not scroll')
    assert(footer.offsetTop + footer.offsetHeight <= modal.clientHeight + 1, 'footer must stay visible')
    for (const pane of [sidebar, list]) {
      const other = pane === sidebar ? list : sidebar
      const before = other.scrollTop
      pane.scrollTop = pane.scrollHeight
      assert(pane.scrollTop > 0 && Math.abs(pane.scrollHeight - pane.scrollTop - pane.clientHeight) <= 1, 'pane must scroll to its last item')
      assert(other.scrollTop === before && body.scrollTop === 0, 'scrolling must not move the other pane or modal')
    }
  } else {
    assert(sidebar.offsetTop + sidebar.offsetHeight <= main.offsetTop, 'narrow windows must keep stacked panes')
  }
  document.body.dataset.result = 'pass'
} catch (error) {
  document.body.dataset.result = String(error)
}
