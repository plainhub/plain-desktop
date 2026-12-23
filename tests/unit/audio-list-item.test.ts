import { h, provide, ref } from 'vue'
import { mediaCatalogKey, mediaSelectionKey } from '@/hooks/media-item'
import { expect, it, vi } from 'vitest'
import defaultCover from '@/assets/audio-cover.svg'
import AudioCover from '@/components/audio/AudioCover.vue'
import FileThumb from '@/components/files/FileThumb.vue'
import ListItemPhone from '@/components/base/ListItemPhone.vue'
import FieldId from '@/components/FieldId.vue'
import RawDataPopup from '@/components/RawDataPopup.vue'
import { formatTimeAgo } from '@/lib/format'
import { DataType } from '@/lib/data'
import CollectionItemLayout from '@/components/CollectionItemLayout.vue'
import AudioListItem from '@/views/audios/AudioListItem.vue'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { developerMode: false } }) }))
vi.mock('@/lib/api/file', () => ({ getFileUrl: (id: string, query: string) => id + query }))
vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))
clientTemplate(AudioCover, 'src/components/audio/AudioCover.vue')
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')
clientTemplate(FieldId, 'src/components/FieldId.vue')
clientTemplate(RawDataPopup, 'src/components/RawDataPopup.vue')
clientTemplate(CollectionItemLayout, 'src/components/CollectionItemLayout.vue')
clientTemplate(AudioListItem, 'src/views/audios/AudioListItem.vue')
clientTemplate(ListItemPhone, 'src/components/base/ListItemPhone.vue')

it.each([
  [false, true, 0], [true, true, 1], [false, false, 1], [true, false, 0],
] as const)('uses the default cover on thumbnail failure and preserves artist, duration and optional updated time (compact=%s, time=%s, index=%s)', async (isPhone, showUpdatedAt, index) => {
  const item = {
    id: 'track', title: 'Sample track', artist: 'Sample artist', durationMs: 195_000, size: 1024,
    path: '/test.mp3', fileId: 'track', updatedAt: '2026-01-01T00:00:00Z', createdAt: '2025-01-01T00:00:00Z',
    bucketId: 'music', tags: [],
  }
  const onViewBucket = vi.fn()
  const toggleSelect = vi.fn()
  const handleItemClick = vi.fn()
  const view = renderView({ setup() {
    provide(mediaSelectionKey, {
      selection: { selectedIdSet: new Set(), shiftEffectingIdSet: new Set(), checked: false, shouldSelect: false, handleItemClick, handleMouseOver: vi.fn(), toggleSelect },
      view: vi.fn(),
    })
    provide(mediaCatalogKey, { dataType: DataType.AUDIO, bucketsMap: ref({ music: { name: 'Music', id: 'music', count: 1 } }), tags: ref([]), viewBucket: onViewBucket })
    return () => h(AudioListItem, { item, isPhone, showUpdatedAt, index })
  } }, {}, { ListItemPhone, FieldId, VCheckbox: () => h('input'), ItemTags: () => null })
  try {
    click(nodes(view.root).find(el => el.tag === 'input')!)
    expect(toggleSelect).toHaveBeenCalledExactlyOnceWith(expect.anything(), item, index)
    click(nodes(view.root).find(el => el.tag === 'a')!)
    expect(onViewBucket).toHaveBeenCalledExactlyOnceWith('music')
    expect(handleItemClick).not.toHaveBeenCalled()
    click(nodes(view.root).find(el => el.tag === 'section')!)
    expect(handleItemClick).toHaveBeenCalledExactlyOnceWith(expect.anything(), item, index, expect.any(Function))
    const cover = nodes(view.root).find(el => el.tag === 'img')!
    expect(cover.props.src).toBe('track&size=SM&v=2026-01-01T00%3A00%3A00Z')
    expect(cover.props.loading).toBeUndefined()
    expect(cover.props.fetchpriority).toBeUndefined()
    fire(cover, 'onError', {})
    await flush()
    expect(nodes(view.root).find(el => el.tag === 'img')?.props.src).toBe(defaultCover)
    const subtitle = nodes(view.root).find(el => el.props.class === 'subtitle')!
    expect(content(subtitle)).toContain('Sample artist')
    expect(content(subtitle)).toContain('03:15')
    if (!isPhone) {
      const number = nodes(view.root).find(el => el.props.class?.split(' ').includes('number'))
      expect(number?.tag).toBe('span')
      expect(content(number!)).toBe(String(index + 1))
    }
    const time = nodes(view.root).find(el => el.props.class === 'time')
    if (showUpdatedAt) {
      expect(content(time!)).toBe(formatTimeAgo(item.updatedAt))
    } else {
      expect(time).toBeUndefined()
    }
  } finally { view.unmount() }
})
