import { expect, it, vi } from 'vitest'
import FileThumb from '@/components/files/FileThumb.vue'
import ListItemPhone from '@/components/base/ListItemPhone.vue'
import FieldId from '@/components/FieldId.vue'
import RawDataPopup from '@/components/RawDataPopup.vue'
import { formatTimeAgo } from '@/lib/format'
import { DataType } from '@/lib/data'
import AudioListItem from '@/views/audios/AudioListItem.vue'
import { clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { developerMode: false } }) }))
vi.mock('@/lib/api/file', () => ({ getFileUrl: () => '/cover.png', getFileExtension: () => 'mp3' }))
vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')
clientTemplate(FieldId, 'src/components/FieldId.vue')
clientTemplate(RawDataPopup, 'src/components/RawDataPopup.vue')
clientTemplate(AudioListItem, 'src/views/audios/AudioListItem.vue')
clientTemplate(ListItemPhone, 'src/components/base/ListItemPhone.vue')

it.each([
  [false, true, 0], [true, true, 1], [false, false, 1], [true, false, 0],
] as const)('keeps artist and duration and shows updated time only when requested (compact=%s, time=%s, index=%s)', (isPhone, showUpdatedAt, index) => {
  const item = {
    id: 'track', title: 'Sample track', artist: 'Sample artist', durationMs: 195_000, size: 1024,
    path: '/test.mp3', fileId: 'track', updatedAt: '2026-01-01T00:00:00Z', createdAt: '2025-01-01T00:00:00Z',
    bucketId: 'music', tags: [],
  }
  const view = renderView(AudioListItem, {
    item, isPhone, showUpdatedAt, index, selectedIds: [], shiftEffectingIds: [], shouldSelect: false,
    bucketsMap: { music: { name: 'Music' } }, filter: {}, tags: [], dataType: DataType.AUDIO,
    animatingIds: [], playLoading: false, playPath: '', mainStore: {},
    ...Object.fromEntries([
      'handleItemClick', 'handleMouseOver', 'toggleSelect', 'viewBucket', 'deleteItem', 'restore',
      'downloadFile', 'trash', 'handleRemoveFromPlaylist', 'addToPlaylist', 'play', 'pause',
      'isAudioPlaying', 'isInPlaylist', 'restoreLoading', 'trashLoading',
    ].map(key => [key, vi.fn()])),
  }, { FileThumb, ListItemPhone, FieldId, VCheckbox: () => null, ItemTags: () => null, AudioActionButtons: () => null })
  try {
    const cover = nodes(view.root).find(el => el.tag === 'img')!
    expect(cover.props.src).toBe('/cover.png')
    expect(cover.props.loading).toBeUndefined()
    expect(cover.props.fetchpriority).toBeUndefined()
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
