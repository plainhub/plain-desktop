import { expect, it, vi } from 'vitest'
import { h, provide, ref } from 'vue'
import { mediaCatalogKey, mediaActionsKey } from '@/hooks/media-item'
import MediaItemActions from '@/components/media/MediaItemActions.vue'
import AudioActionButtons from '@/views/audios/AudioActionButtons.vue'
import VDropdownMenu from '@/components/base/VDropdownMenu.vue'
import DeleteConfirmPopup from '@/components/base/DeleteConfirmPopup.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import { DataType } from '@/lib/data'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
clientTemplate(MediaItemActions, 'src/components/media/MediaItemActions.vue')
clientTemplate(AudioActionButtons, 'src/views/audios/AudioActionButtons.vue')
clientTemplate(VDropdownMenu, 'src/components/base/VDropdownMenu.vue')
clientTemplate(DeleteConfirmPopup, 'src/components/base/DeleteConfirmPopup.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
clientTemplate(VFilledButton, 'src/components/base/VFilledButton.vue')
clientTemplate(VOutlinedButton, 'src/components/base/VOutlinedButton.vue')

it('mounts an audio row confirmation only while open and allows retry after a failed delete', async () => {
  const item = { id: 'track', title: 'Fixture', path: '/fixture/track.flac', tags: [], artist: '', size: 1, bucketId: '', durationMs: 1, createdAt: '', updatedAt: '' }
  const deleteItem = vi.fn(async () => true).mockResolvedValueOnce(false)
  const empty = { render: () => null }
  const view = renderView({ setup() {
    provide(mediaCatalogKey, { dataType: DataType.AUDIO, tags: ref([]), bucketsMap: ref({}), viewBucket: vi.fn() })
    provide(mediaActionsKey, {
      filter: { trash: true }, actions: { trash: vi.fn(), restore: vi.fn(), restoreLoading: () => false, trashLoading: () => false },
      deleteItem, downloadMediaFile: vi.fn(),
    })
    return () => h(AudioActionButtons, { item, animating: false, playLoading: false, playing: false, queued: false, pause: vi.fn() })
  } }, {}, {
    DownloadButton: empty, VIconButton, VFilledButton, VOutlinedButton, DeleteConfirmPopup, VDropdownMenu, TagRelationsDropdown: empty, TagRelationsPicker: empty, VCircularProgress: empty,
  })
  const open = () => click(nodes(view.root).find(node => nodes(node).some(icon => icon.tag === 'i-material-symbols:delete-forever-outline-rounded') && node.tag === 'button')!)
  const button = (label: string) => nodes(view.portal).find(node => node.tag === 'button' && content(node) === label)!
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), getElementById: vi.fn() })
  try {
    expect(view.portal.children).toHaveLength(0)
    open()
    await flush()
    expect(deleteItem).not.toHaveBeenCalled()
    expect(content(view.portal)).toContain('confirm_to_delete_name')
    click(button('cancel'))
    await flush()
    expect(view.portal.children).toHaveLength(0)
    expect(deleteItem).not.toHaveBeenCalled()
    for (const attempt of [1, 2]) {
      open()
      await flush()
      click(button('confirm'))
      await flush()
      expect(deleteItem).toHaveBeenNthCalledWith(attempt, DataType.AUDIO, item)
      expect(view.portal.children).toHaveLength(0)
    }
  } finally { view.unmount(); vi.unstubAllGlobals() }
})
