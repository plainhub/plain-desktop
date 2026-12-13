import { expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import MediaGridItem from '@/components/media/MediaGridItem.vue'
import { DataType } from '@/lib/data'
import { formatFileSize } from '@/lib/format'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

clientTemplate(MediaGridItem, 'src/components/media/MediaGridItem.vue')

it('omits the empty info overlay and shows the image size once available', async () => {
  const size = ref(0)
  const tags = ref([{ id: 'tag', name: 'Travel' }])
  const view = renderView(defineComponent({
    setup: () => () => h(MediaGridItem, {
      item: { id: 'photo', tags: tags.value },
      dataType: DataType.IMAGE,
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

it('opens a read-only search result once on click, Enter or Space without selection controls', () => {
  const open = vi.fn()
  const view = renderView(MediaGridItem, { dataType: DataType.IMAGE, selectable: false, onView: open }, {
    VIconButton: { render: () => h('button') },
    VCheckCircle: { render: () => null },
    ItemTags: { render: () => null },
  })
  try {
    const tile = nodes(view.root).find(node => node.tag === 'section')!
    expect(tile.props.role).toBe('button')
    expect(nodes(tile).some(node => node.tag === 'button')).toBe(false)
    click(tile)
    expect(open).toHaveBeenCalledOnce()
    for (const key of ['Enter', ' ']) {
      fire(tile, 'onKeydown', { key, target: tile, currentTarget: tile, preventDefault() {} })
    }
    expect(open).toHaveBeenCalledTimes(3)
  } finally { view.unmount() }
})

it('previews a Shift deselection without changing the committed selection', async () => {
  const preview = ref<boolean | null>(null)
  const view = renderView({
    setup: () => () => h(MediaGridItem, { dataType: DataType.IMAGE, selected: true, shiftPreview: preview.value }),
  }, {}, {
    VIconButton: { render() { return h('button', this.$slots.default?.()) } },
    VCheckCircle: { render: () => h('check') },
    ItemTags: { render: () => null },
  })
  const checked = () => nodes(view.root).find(node => node.tag === 'check')!.props.checked
  try {
    expect(checked()).toBe(true)
    preview.value = false
    await flush()
    expect(checked()).toBe(false)
    expect(nodes(view.root).find(node => node.tag === 'section')!.props.class).toContain('selected selecting')
    preview.value = null
    await flush()
    expect(checked()).toBe(true)
  } finally { view.unmount() }
})
