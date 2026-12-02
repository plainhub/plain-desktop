import { expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import MediaGridItem from '@/components/media/MediaGridItem.vue'
import { DataType } from '@/lib/data'
import { formatFileSize } from '@/lib/format'
import { clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

clientTemplate(MediaGridItem, 'src/components/media/MediaGridItem.vue')

it('omits the empty info overlay and shows the image size once available', async () => {
  const size = ref(0)
  const tags = ref([{ id: 'tag', name: 'Travel' }])
  const view = renderView(defineComponent({
    setup: () => () => h(MediaGridItem, {
      item: { id: 'photo', tags: tags.value },
      dataType: DataType.IMAGE,
      checked: false,
      selected: false,
      shiftSelected: false,
      shouldSelect: false,
      selectable: false,
    }, size.value > 0 ? { 'info-right': () => formatFileSize(size.value) } : {}),
  }), {}, {
    VIconButton: { render: () => null },
    VCheckCircle: { render: () => null },
    ItemTags: {
      props: ['tags'],
      setup: props => () => h('span', props.tags.map((tag: { name: string }) => tag.name).join('')),
    },
  })
  const info = () => nodes(view.root).find(node => String(node.props.class).split(' ').includes('info'))
  try {
    expect(content(info()!)).toBe('Travel')
    tags.value = []
    await flush()
    expect(info()).toBeUndefined()
    tags.value = [{ id: 'tag', name: 'Travel' }]

    size.value = 1024
    await flush()
    expect(content(info()!)).toContain('Travel')
    expect(content(info()!)).toContain(formatFileSize(1024))
  } finally {
    view.unmount()
  }
})
