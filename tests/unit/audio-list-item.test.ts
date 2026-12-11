import { expect, it, vi } from 'vitest'
import ListItemPhone from '@/components/base/ListItemPhone.vue'
import { formatTimeAgo } from '@/lib/format'
import { DataType } from '@/lib/data'
import AudioListItem from '@/views/audios/AudioListItem.vue'
import { clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/lib/prefs/appearance', () => ({ get: (_key: string, fallback: unknown) => fallback }))
vi.mock('@/lib/api/file', () => ({ getFileUrl: () => '/cover.png', getFileExtension: () => 'mp3' }))
clientTemplate(AudioListItem, 'src/views/audios/AudioListItem.vue')
clientTemplate(ListItemPhone, 'src/components/base/ListItemPhone.vue')

it.each([
  [false, true], [true, true], [false, false], [true, false],
])('keeps artist and duration and shows updated time only when requested (compact=%s, time=%s)', (isPhone, showUpdatedAt) => {
  const item = {
    id: 'track', title: 'Sample track', artist: 'Sample artist', durationMs: 195_000, size: 1024,
    path: '/test.mp3', fileId: 'track', updatedAt: '2026-01-01T00:00:00Z', createdAt: '2025-01-01T00:00:00Z',
    bucketId: 'music', tags: [],
  }
  const view = renderView(AudioListItem, {
    item, isPhone, showUpdatedAt, index: 0, selectedIds: [], shiftEffectingIds: [], shouldSelect: false,
    imageErrorIds: [], bucketsMap: { music: { name: 'Music' } }, filter: {}, tags: [], dataType: DataType.AUDIO,
    animatingIds: [], playLoading: false, playPath: '', mainStore: {},
    ...Object.fromEntries([
      'handleItemClick', 'handleMouseOver', 'toggleSelect', 'onImageError', 'viewBucket', 'deleteItem', 'restore',
      'downloadFile', 'trash', 'handleRemoveFromPlaylist', 'addToPlaylist', 'play', 'pause',
      'isAudioPlaying', 'isInPlaylist', 'restoreLoading', 'trashLoading',
    ].map(key => [key, vi.fn()])),
  }, { ListItemPhone, FieldId: () => null, VCheckbox: () => null, ItemTags: () => null, AudioActionButtons: () => null })
  try {
    const subtitle = nodes(view.root).find(el => el.props.class === 'subtitle')!
    expect(content(subtitle)).toContain('Sample artist')
    expect(content(subtitle)).toContain('03:15')
    const time = nodes(view.root).find(el => el.props.class === 'time')
    if (showUpdatedAt) {
      expect(content(time!)).toBe(formatTimeAgo(item.updatedAt))
    } else {
      expect(time).toBeUndefined()
    }
  } finally { view.unmount() }
})
