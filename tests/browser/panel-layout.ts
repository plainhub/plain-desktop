import { createApp, defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import LayoutPanel from '@/components/LayoutPanel.vue'
import FileItemLayout, { fileRowEstimate } from '@/views/files/FileItemLayout.vue'
import FileActionButtons from '@/views/files/FileActionButtons.vue'
import VirtualList from '@/components/virtualscroll'
import { useCompactLayout } from '@/hooks/panel-layout'
import tooltip from '@/plugins/tooltip'
import '@/styles/main.scss'

const files = Array.from({ length: 100 }, (_, index) => ({
  id: String(index), name: index % 2 ? 'sample.py' : 'Shared', isDir: index % 2 === 0, size: 6256, updatedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', isSystem: false, fileId: String(index), extension: '', childCount: 19, path: '/fixture/' + index,
}))
const FileList = defineComponent({
  setup() {
    const compact = useCompactLayout()
    const selected = ref('')
    return () => h(VirtualList, {
      dataKey: 'id', dataSources: files, keeps: 12, estimateSize: fileRowEstimate(compact.value),
      class: 'main-list scroller', style: 'height:320px;overflow:auto',
    }, { item: ({ item, index }: { item: typeof files[number]; index: number }) => h(FileItemLayout, {
      item, index, isPhone: compact.value, selected: selected.value === item.id, checked: selected.value === item.id,
      'data-id': item.id, onCheckboxClick: () => { selected.value = item.id },
    }, { actions: () => h(FileActionButtons, { item, canPaste: false }) }) })
  },
})
const app = createApp({
  setup: () => () => h(LayoutPanel, { as: 'main', class: 'main-files', style: 'width:720px' }, {
    default: ({ compact }: { compact: boolean }) => [
      h('span', { id: 'parent-layout' }, compact ? 'compact' : 'wide'),
      h(LayoutPanel, { as: 'aside' }, { default: () => h(FileList) }),
    ],
  }),
})
app.use(createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false, messages: { en: { x_items: '{count} items' } } }))
app.use(tooltip).mount('#app')

async function settleLayout() {
  for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame)
}

const panel = document.querySelector<HTMLElement>('aside')!
const list = panel.querySelector<HTMLElement>('.scroller')!
const windowWidth = innerWidth
function firstVisibleRow() {
  return [...list.querySelectorAll<HTMLElement>('[data-id]')].find(row => row.getBoundingClientRect().bottom > list.getBoundingClientRect().top + 1)!
}

await settleLayout()
list.scrollTop = 1100
await settleLayout()
const selectedId = firstVisibleRow().dataset.id
firstVisibleRow().querySelector<HTMLInputElement>('input')!.click()
for (const width of [320, 400, 480, 481, 640, 400]) {
  panel.style.width = width + 'px'
  await settleLayout()
  for (const subtitle of list.querySelectorAll('.subtitle-container, .file-item .subtitle')) {
    const [size, time] = subtitle.querySelectorAll('span:not(:has(span))')
    if (size.getBoundingClientRect().top !== time.getBoundingClientRect().top) {
      throw new Error('File size or folder count and time must share a line at ' + width + 'px')
    }
  }
  const row = firstVisibleRow()
  if (innerWidth !== windowWidth || document.querySelector('#parent-layout')?.textContent !== 'wide' ||
      row.matches('.list-item-phone') !== (width <= 480) || row.dataset.id !== selectedId ||
      !row.querySelector<HTMLInputElement>('input')?.checked || row.scrollWidth > row.clientWidth) {
    throw new Error('File layout or scroll selection changed incorrectly at ' + width + 'px')
  }
}
document.body.dataset.result = 'pass'
