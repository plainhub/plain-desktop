import { expect, it, vi } from 'vitest'
import { h, provide, reactive, ref } from 'vue'
import MediaItemActions from '@/components/media/MediaItemActions.vue'
import { mediaActionsKey, mediaCatalogKey } from '@/hooks/media-item'
import { DataType } from '@/lib/data'
import { click, clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

clientTemplate(MediaItemActions, 'src/components/media/MediaItemActions.vue')

it.each([DataType.IMAGE, DataType.VIDEO, DataType.AUDIO] as const)('uses the current %s row for downloads, trash, restore and confirmed deletion', async dataType => {
  const filter = reactive({ trash: false })
  const item = ref({
    id: 'a', title: 'first', path: '/first', size: 1, tags: [], bucketId: 'album', createdAt: '', updatedAt: '', fileId: '',
    ...(dataType === DataType.VIDEO ? { durationMs: 1000 } : {}),
  })
  const actions = { trash: vi.fn(), restore: vi.fn(), trashLoading: vi.fn(), restoreLoading: vi.fn() }
  const deleteItem = vi.fn()
  const downloadMediaFile = vi.fn()
  const view = renderView({
    setup() {
      provide(mediaCatalogKey, { dataType, bucketsMap: ref({}), tags: ref([]), viewBucket: vi.fn() })
      provide(mediaActionsKey, { filter, actions, deleteItem, downloadMediaFile })
      return () => h(MediaItemActions, { item: item.value })
    },
  }, {}, {
    VIconButton: { render: () => h('button') },
    DownloadButton: { render: () => h('download') },
    TagRelationsPicker: () => null,
    TagRelationsDropdown: { render: () => h('tags') },
    DeleteConfirmPopup: { render: () => h('popup') },
  })
  const find = (tag: string) => nodes(view.root).filter(node => node.tag === tag)
  try {
    expect(actions.trashLoading).toHaveBeenCalledWith('ids:a')
    click(find('button')[0])
    expect(actions.trash).toHaveBeenCalledWith(dataType, 'ids:a')
    expect(find('tags')[0].props.item).toEqual({ key: 'a' })
    item.value = { ...item.value, id: 'b', title: 'second' }
    filter.trash = true
    await flush()
    expect(find('tags')).toHaveLength(0)
    fire(find('download')[0], 'onDownload', undefined)
    expect(downloadMediaFile).toHaveBeenCalledWith(item.value)
    expect(actions.restoreLoading).toHaveBeenCalledWith('ids:b')
    click(find('button')[1])
    expect(actions.restore).toHaveBeenCalledWith(dataType, 'ids:b')
    click(find('button')[0])
    await flush()
    expect(deleteItem).not.toHaveBeenCalled()
    expect(find('popup')[0].props.modelValue).toBe(true)
    fire(find('popup')[0], 'onConfirm', undefined)
    await flush()
    expect(deleteItem).toHaveBeenCalledWith(dataType, item.value)
    expect(find('popup')).toHaveLength(0)
  } finally { view.unmount() }
})
