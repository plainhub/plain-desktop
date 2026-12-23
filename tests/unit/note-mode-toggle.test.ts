import { expect, it } from 'vitest'
import { h, nextTick, ref } from 'vue'
import type { ViewMode } from '@/hooks/note-edit'
import NoteModeToggle from '@/views/notes/NoteModeToggle.vue'
import { click, clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

it('separates source from the two primary modes and remembers the editor', async () => {
  const mode = ref<ViewMode>('editor')
  const component = clientTemplate(NoteModeToggle, 'src/views/notes/NoteModeToggle.vue')
  const view = renderView({ render: () => h(component, { mode: mode.value, 'onUpdate:mode': (value: ViewMode) => { mode.value = value } }) })
  const buttons = () => nodes(view.root).filter(node => node.tag === 'button')
  const press = async (index: number) => { click(buttons()[index]!); await nextTick() }
  const selection = () => buttons().map(button => button.props['aria-pressed'])
  try {
    expect(buttons().map(button => button.props['aria-label'])).toEqual(['markdown_source', 'editor_view', 'note_reading'])
    expect(selection()).toEqual([false, true, false])
    await press(0)
    expect(mode.value).toBe('source')
    expect(selection()).toEqual([true, true, false])
    await press(2)
    expect(mode.value).toBe('preview')
    expect(selection()).toEqual([false, false, true])
    expect(buttons()[0]!.props.disabled).toBe(true)
    await press(1)
    expect(mode.value).toBe('source')
    await press(0)
    expect(mode.value).toBe('editor')
    await press(2)
    await press(1)
    expect(mode.value).toBe('editor')
  } finally { view.unmount() }
})
