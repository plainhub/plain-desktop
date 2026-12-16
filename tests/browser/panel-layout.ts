import { createApp, defineComponent, h, provide, ref } from 'vue'
import { mediaCatalogKey, mediaSelectionKey, mediaActionsKey } from '@/hooks/media-item'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import MediaListItem from '@/components/media/MediaListItem.vue'
import LayoutPanel from '@/components/LayoutPanel.vue'
import VTextField from '@/components/base/VTextField.vue'
import { formatTimeAgo } from '@/lib/format'
import { DataType } from '@/lib/data'
import AudioActionButtons from '@/views/audios/AudioActionButtons.vue'
import AudioListItem from '@/views/audios/AudioListItem.vue'
import FileItemLayout, { fileRowEstimate } from '@/views/files/FileItemLayout.vue'
import FileListItem from '@/views/files/FileListItem.vue'
import { useTempStore } from '@/stores/temp'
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
const start = '2026-01-01T00:00:00Z'
const song = {
  id: 'track', title: 'Sample track', artist: 'Sample artist', durationMs: 195_000,
  fileId: '/ficons/mp3.svg', path: '/sample.mp3', extension: 'mp3', size: 1024,
  bucketId: '', albumFileId: '', updatedAt: start, createdAt: '2025-01-01T00:00:00Z', tags: [],
}
const noop = () => {}
const showUpdatedAt = ref(true)
const audioRow = (compact: boolean, index: number) => {
  const item = { ...song, id: String(index) }
  return h(AudioListItem, {
    item, index, isPhone: compact, showUpdatedAt: showUpdatedAt.value,
  }, { actions: () => h(AudioActionButtons, {
    item, animating: false, queued: false, playLoading: false, playing: index === 1, pause: noop,
  }) })
}
const MediaRow = defineComponent({
  props: { video: Boolean, compact: Boolean },
  setup(props) {
    provide('compactLayout', ref(props.compact))
    provide(mediaCatalogKey, { dataType: props.video ? DataType.VIDEO : DataType.IMAGE, bucketsMap: ref({}), tags: ref([]), viewBucket: noop })
    const fileId = new URL(props.video ? './portrait.svg' : './landscape.svg', location.href).href
    const item = { id: 'fixture', title: 'Sample', size: 1024, fileId, path: fileId, bucketId: '', tags: [], createdAt: start, updatedAt: start, ...(props.video ? { durationMs: 1200 } : {}) }
    return () => h(MediaListItem, { item, index: 0 })
  },
})
const app = createApp({
  setup: () => () => h(LayoutPanel, { as: 'main', class: 'main-files', style: 'width:720px' }, {
    default: ({ compact }: { compact: boolean }) => [
      h('span', { id: 'parent-layout' }, compact ? 'compact' : 'wide'),
      h(VTextField, { type: 'search', variant: 'filled' }, { 'leading-icon': () => h('svg', { width: 20, height: 20 }) }),
      h('div', { class: 'main-list' }, [false, true].map(isPhone =>
        h(FileListItem, {
          item: { ...files[1]!, name: 'landscape.svg', extension: 'svg', path: new URL('./landscape.svg', location.href).href },
          index: 0, isPhone, selectedIds: [], shiftEffectingIds: [], shouldSelect: false,
          handleItemClick: noop, handleMouseOver: noop, toggleSelect: noop, viewItem: noop, clickItem: noop,
        }),
      )),
      h('div', { class: 'main-list media-list' }, [false, true].flatMap(compact =>
        [false, true].map(video => h(MediaRow, { compact, video })),
      )),
      h(LayoutPanel, { as: 'aside' }, { default: () => h(FileList) }),
      h(LayoutPanel, { as: 'div', compactWidth: 640, class: 'main-list audio-list' }, {
        default: ({ compact }: { compact: boolean }) => [audioRow(compact, 0), audioRow(compact, 1)],
      }),
    ],
  }),
})
app.use(createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false, messages: { en: { x_items: '{count} items' } } }))
app.use(createPinia()).use(tooltip)
useTempStore().urlTokenKey = new Uint8Array(32)
app.provide(mediaSelectionKey, {
  selection: { selectedIdSet: new Set(), shiftEffectingIdSet: new Set(), checked: false, shouldSelect: false, handleItemClick: noop, handleMouseOver: noop, toggleSelect: noop },
  view: noop,
})
app.provide(mediaCatalogKey, { dataType: DataType.AUDIO, bucketsMap: ref({}), tags: ref([]), viewBucket: noop })
app.provide(mediaActionsKey, {
  filter: {}, actions: { trash: async () => {}, restore: async () => {}, restoreLoading: () => false, trashLoading: () => false },
  deleteItem: async () => false, downloadMediaFile: async () => {},
})
app.mount('#app')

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
const field = document.querySelector<HTMLInputElement>('input[type="search"]')!
const icon = document.querySelector('.leading-icon svg')!.getBoundingClientRect()
const iconCenter = icon.left + icon.width / 2 - field.getBoundingClientRect().left
if (Math.abs(iconCenter - parseFloat(getComputedStyle(field).paddingLeft) / 2) > 0.5) {
  throw new Error(`Search icon is off center at ${iconCenter}px`)
}
for (const [row, size, expected] of [['.file-item', 50, 1], ['.media-item', 50, 2], ['.list-item-phone', 40, 3]] as const) {
  const thumbnails = document.querySelectorAll<HTMLImageElement>(`main > .main-list:not(.audio-list) ${row} .image img`)
  if (thumbnails.length !== expected) throw new Error(`Missing thumbnails for ${row}`)
  for (const thumbnail of thumbnails) {
    await thumbnail.decode()
    const style = getComputedStyle(thumbnail)
    if (thumbnail.width !== size || thumbnail.height !== size || style.objectFit !== 'cover' || style.objectPosition !== '50% 50%') {
      throw new Error(`Expected a centered ${size}px square, got ${thumbnail.width}×${thumbnail.height} with ${style.objectFit}`)
    }
  }
}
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
const audios = document.querySelector<HTMLElement>('.audio-list')!
for (const showTime of [true, false, true]) {
  showUpdatedAt.value = showTime
  for (const width of [720, 641, 640, 520, 320, 720]) {
    audios.style.width = width + 'px'
    await settleLayout()
    for (const [index, row] of [...audios.querySelectorAll<HTMLElement>('section')].entries()) {
      const time = row.querySelector('.time')
      if ((time?.textContent?.trim() ?? null) !== (showTime ? formatTimeAgo(song.updatedAt) : null)) {
        throw new Error('Audio row must show only the updated time when requested at ' + width + 'px')
      }
      if (width > 640 && getComputedStyle(row).gridTemplateColumns.split(' ').length !== (showTime ? 5 : 4)) {
        throw new Error('Wide audio row must not reserve a hidden time column')
      }
      const actions = row.querySelector<HTMLElement>('.actions')!
      if (width > 640) {
        const card = row.getBoundingClientRect()
        for (const element of [row.querySelector('.image')!, actions]) {
          const rect = element.getBoundingClientRect()
          const top = rect.top - card.top
          const bottom = card.bottom - rect.bottom
          if (Math.abs(top - bottom) > 1) {
            throw new Error(`Audio ${element.className} has unequal vertical gaps at ${width}px: ${top} and ${bottom}`)
          }
        }
      }
      const buttons = [...actions.querySelectorAll('button.btn-icon')]
      if (row.matches('.list-item-phone') !== (width <= 640) ||
          row.scrollWidth > row.clientWidth ||
          row.querySelector('.subtitle .artist')?.textContent !== song.artist ||
          row.querySelector('.subtitle .duration')?.textContent?.trim() !== '03:15' ||
          buttons.length !== 4 + index) {
        throw new Error('Audio row does not fit or show the correct metadata and controls at ' + width + 'px')
      }
      if (width > 640 && actions.getBoundingClientRect().width !== 240) {
        document.body.dataset.result = 'audio-actions-width'
        throw new Error('Wide audio rows must keep a 240px actions column')
      }
    }
  }
}
document.body.dataset.result = 'pass'
