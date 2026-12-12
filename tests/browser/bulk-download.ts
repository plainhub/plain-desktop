import { createApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import DownloadButton from '@/components/DownloadButton.vue'
import { download } from '@/lib/api/file'
import tooltip from '@/plugins/tooltip'
import files from '@/locales/en-US/files'
import '@/styles/main.scss'

function fixtureDownload(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
  download(url, name)
}
createApp({
  render: () => h(DownloadButton, {
    single: new URLSearchParams(location.search).has('single'),
    onDownload: () => fixtureDownload('single.txt', new Uint8Array([7])),
    onDownloadEach: () => {
      fixtureDownload('first.txt', new Uint8Array([1]))
      fixtureDownload('second.txt', new Uint8Array([2]))
    },
    onDownloadZip: () => {
      const bytes = new Uint8Array(22)
      bytes.set([0x50, 0x4b, 5, 6])
      fixtureDownload('archive.zip', bytes)
    },
  }),
}).use(createI18n({ legacy: false, locale: 'en', messages: { en: { ...files, edit: 'Edit' } } })).use(tooltip).mount('#app')

if (new URLSearchParams(location.search).has('check-layout')) {
  document.querySelector<HTMLButtonElement>('.v-dropdown-container button')!.click()
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const menu = document.querySelector<HTMLElement>('.transfer-menu')!
  const destination = menu.querySelector<HTMLElement>('.destination')!
  const path = destination.querySelector<HTMLElement>('.path')!
  const menuBounds = menu.getBoundingClientRect()
  const rowBounds = destination.getBoundingClientRect()
  const textFits = path.scrollWidth <= path.clientWidth
  const single = new URLSearchParams(location.search).has('single')
  const compact = single && destination.tagName === 'DIV'
  const maxWidth = Math.min(304, window.innerWidth - 32)
  const expectedWidth = compact ? menuBounds.width < maxWidth : menuBounds.width === maxWidth
  document.body.dataset.result = rowBounds.left >= menuBounds.left && rowBounds.right <= menuBounds.right && textFits && expectedWidth
    ? 'pass'
    : `unexpected download menu layout: row ${rowBounds.width}px, menu ${menuBounds.width}px`
}
