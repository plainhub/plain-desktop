import { createApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import BulkDownloadButton from '@/components/BulkDownloadButton.vue'
import { download } from '@/lib/api/file'
import tooltip from '@/plugins/tooltip'
import files from '@/locales/en-US/files'
import '@/styles/main.scss'

function fixtureDownload(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
  download(url, name)
}
createApp({
  render: () => h(BulkDownloadButton, {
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
