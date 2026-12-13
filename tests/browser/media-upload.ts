import { createApp, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import MediaPageActions from '@/components/media/MediaPageActions.vue'
import tooltip from '@/plugins/tooltip'
import '@/styles/main.scss'

const path = '/fixtures/archive/' + 'long-folder-name-'.repeat(12)
const app = createApp({
  render: () => h(MediaPageActions, {
    placement: 'top',
    filterTrash: false, checked: false,
    settings: { sortBy: ref(''), sortItems: [], scrollPaging: ref(false) },
    hideMoreMenu: true,
    upload: { dir: path, editable: true, onUploadFiles: () => {}, onUploadDir: () => {}, folders: [path, '/fixtures/archive/photos'], load: async () => true, select: async () => {}, chooseDirectory: async () => true },
  }),
})
app.provide('compactLayout', ref(false))
app.use(createI18n({ legacy: false, locale: 'en', messages: { en: {
  upload: 'Upload', upload_files: 'Upload files', upload_folder: 'Upload folder', save_to: 'Save to', edit: 'Edit',
} } })).use(tooltip).mount('#app')

document.querySelector<HTMLElement>('.v-dropdown-container button')!.click()
await new Promise(resolve => setTimeout(resolve, 50))
const menu = document.querySelector<HTMLElement>('.v-dropdown-portal')!
const destination = menu.querySelector<HTMLElement>('.destination')!
const pathLabel = destination.querySelector<HTMLElement>('.path')!
const rows = [...menu.querySelectorAll<HTMLElement>('.dropdown-item')]
document.body.dataset.result = rows.length === 3 && rows.every(row => row.offsetHeight === 40) &&
  rows.slice(0, 2).every(row => {
    const range = document.createRange()
    range.selectNodeContents(row)
    return !row.querySelector('svg') && range.getBoundingClientRect().left === destination.querySelector('.label')!.getBoundingClientRect().left
  }) &&
  destination.title === path && pathLabel.textContent === path && pathLabel.scrollWidth > pathLabel.clientWidth &&
  getComputedStyle(pathLabel).whiteSpace === 'nowrap' ? 'pass' : 'fail'
