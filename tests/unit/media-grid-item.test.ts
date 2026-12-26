import { expect, it, vi } from 'vitest'
import { h, provide, proxyRefs, reactive, ref } from 'vue'
import MediaGridItem from '@/components/media/MediaGridItem.vue'
import { mediaCatalogKey, mediaSelectionKey } from '@/hooks/media-item'
import { useSelectable } from '@/hooks/list'
import { DataType } from '@/lib/data'
import type { IImageItem } from '@/lib/interfaces'
import { formatFileSize } from '@/lib/format'
import { clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/components/media/MediaThumbnail.vue', () => ({ default: { render: () => h('img') } }))
vi.mock('@/lib/api/file', () => ({ getFileUrl: () => '/thumbnail.png', getFileName: (path: string) => path.split('/').pop() || '' }))
clientTemplate(MediaGridItem, 'src/components/media/MediaGridItem.vue')

function mountTile() {
  const item = reactive<IImageItem>({
    id: 'photo', path: '/photo.jpg', fileId: 'file', title: 'Photo', bucketId: 'album',
    size: 0, tags: [], createdAt: '', updatedAt: '',
  })
  const selection = proxyRefs(useSelectable(ref([item])))
  const view = renderView({
    setup() {
      provide(mediaSelectionKey, { selection, view: vi.fn() })
      provide(mediaCatalogKey, { dataType: DataType.IMAGE, bucketsMap: ref({}), tags: ref([]), viewBucket: vi.fn() })
      return () => h(MediaGridItem, { item, index: 0 })
    },
  }, {}, {
    VIconButton: { render() { return h('button', this.$slots.default?.()) } },
    VCheckCircle: { render: () => h('check') },
    ItemTags: { props: ['tags'], setup: props => () => h('span', props.tags.map((tag: { name: string }) => tag.name).join('')) },
  })
  return { view, item, selection }
}

it('omits empty overlays and renders tags and size as they arrive', async () => {
  const { view, item } = mountTile()
  Object.assign(item, { durationMs: 1000 })
  const info = () => nodes(view.root).find(node => String(node.props.class).split(' ').includes('info'))
  try {
    expect(info()).toBeUndefined()
    expect(nodes(view.root).find(node => node.tag === 'img')?.props.alt).toBe('photo.jpg')
    item.tags = [{ id: 'tag', name: 'Travel', count: 1 }]
    await flush()
    expect(content(info()!)).toBe('Travel')
    item.size = 1024
    await flush()
    expect(content(info()!)).toContain('Travel')
    expect(content(info()!)).toContain(formatFileSize(1024))
  } finally { view.unmount() }
})

it('previews a Shift deselection without changing the committed selection', async () => {
  const { view, item, selection } = mountTile()
  const checked = () => nodes(view.root).find(node => node.tag === 'check')!.props.checked
  try {
    selection.selectedIds = [item.id]
    await flush()
    expect(checked()).toBe(true)
    selection.shiftEffectingIds = [item.id]
    await flush()
    expect(checked()).toBe(false)
    expect(nodes(view.root).find(node => node.tag === 'section')!.props.class).toContain('selected selecting')
    selection.shiftEffectingIds = []
    await flush()
    expect(checked()).toBe(true)
  } finally { view.unmount() }
})
