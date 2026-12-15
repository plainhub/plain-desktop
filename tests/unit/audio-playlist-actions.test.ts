import { afterEach, expect, it, vi } from 'vitest'
import { h, provide, ref } from 'vue'
import { mediaCatalogKey, mediaActionsKey } from '@/hooks/media-item'
import MediaItemActions from '@/components/media/MediaItemActions.vue'
import { DataType } from '@/lib/data'
import AudioPlaylistRemoveButton from '@/views/audios/AudioPlaylistRemoveButton.vue'
import AudioActionButtons from '@/views/audios/AudioActionButtons.vue'
import { removePlaylistTracksKey } from '@/views/audios/hooks/audio-library'
import DownloadButton from '@/components/DownloadButton.vue'
import TransferDropdown from '@/components/TransferDropdown.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/desktop-download-directories', () => ({
  desktopDirectories: { value: ['/fixture'] }, readDesktopDirectories: vi.fn(),
}))
clientTemplate(AudioPlaylistRemoveButton, 'src/views/audios/AudioPlaylistRemoveButton.vue')
clientTemplate(MediaItemActions, 'src/components/media/MediaItemActions.vue')
clientTemplate(AudioActionButtons, 'src/views/audios/AudioActionButtons.vue')
clientTemplate(DownloadButton, 'src/components/DownloadButton.vue')
clientTemplate(TransferDropdown, 'src/components/TransferDropdown.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
afterEach(() => vi.unstubAllGlobals())

it('keeps playlist removal separate from queue, tags, trash and download destination controls', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  const remove = vi.fn()
  const trash = vi.fn()
  const downloadFile = vi.fn()
  const queue = vi.fn()
  const empty = () => null
  const view = renderView({ setup() {
    provide(removePlaylistTracksKey, remove)
    provide(mediaCatalogKey, { dataType: DataType.AUDIO, tags: ref([]), bucketsMap: ref({}), viewBucket: vi.fn() })
    provide(mediaActionsKey, {
      filter: {}, actions: { trash, restore: vi.fn(), restoreLoading: () => false, trashLoading: () => false },
      downloadMediaFile: downloadFile, deleteItem: vi.fn(),
    })
    return () => h(AudioActionButtons, {
      item: { id: 'a', title: 'Song', path: '/test.ogg', tags: [], size: 1, artist: '', bucketId: '', durationMs: 1, createdAt: '', updatedAt: '' },
      animating: false, playLoading: false, playing: false, queued: true, onToggleQueue: queue, pause: vi.fn(),
    })
  } }, {}, {
    DownloadButton, VDropdown, VIconButton, VCircularProgress: empty, DeleteConfirmPopup: empty,
    TagRelationsDropdown: empty, TagRelationsPicker: () => h('div', 'picker'),
  }, el => Object.assign(el, { getBoundingClientRect: () => ({ width: 40, left: 0, top: 0, bottom: 40, right: 40 }) }))
  const buttons = () => nodes(view.root).filter(n => n.tag === 'button')
  const action = (label: string) => buttons().find(n => n.props['aria-label'] === label)!
  const toggle = async () => { click(action('actions').parent!); await flush() }
  const menu = (key: string) => nodes(view.portal).find(n => n.tag === 'button' && content(n).includes(key))!
  try {
    expect(buttons()).toHaveLength(3)
    click(action('audio_remove_track'))
    await flush()
    expect(remove).toHaveBeenCalledExactlyOnceWith(['a'])
    expect(queue).not.toHaveBeenCalled()
    expect(trash).not.toHaveBeenCalled()
    click(buttons()[0]!)
    expect(queue).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledOnce()
    await toggle()
    expect(menu('save_to')).toBeDefined()
    click(menu('add_to_tags'))
    await flush()
    expect(content(view.portal)).toBe('picker')
    await toggle()
    await toggle()
    click(menu('download'))
    await flush()
    expect(downloadFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: '/test.ogg' }))
    await toggle()
    click(menu('move_to_trash'))
    await flush()
    expect(trash).toHaveBeenCalledExactlyOnceWith(DataType.AUDIO, 'ids:a')
    expect(content(view.portal)).toBe('')
  } finally { view.unmount() }
})
