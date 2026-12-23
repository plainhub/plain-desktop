import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import Sidebar2ListItem from '@/components/Sidebar2ListItem.vue'
import RawDataPopup from '@/components/RawDataPopup.vue'
import FieldId from '@/components/FieldId.vue'
import { clientTemplate, click, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({ developerMode: true }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: state }) }))
vi.mock('@/components/base/VDropdown.vue', () => ({ default: {
  props: { modelValue: Boolean },
  emits: ['update:modelValue'],
  setup(props: any, { emit, slots }: any) {
    return () => h('div', [h('div', { onClick: () => emit('update:modelValue', !props.modelValue) }, slots.trigger?.()), props.modelValue ? slots.default?.() : null])
  },
} }))

clientTemplate(Sidebar2ListItem, 'src/components/Sidebar2ListItem.vue')
clientTemplate(RawDataPopup, 'src/components/RawDataPopup.vue')
clientTemplate(FieldId, 'src/components/FieldId.vue')

it.each([true, false])('shows the note ordinal and preserves selection in developer mode %s', async (developerMode) => {
  state.developerMode = developerMode
  const item = { id: 'fixture-note', title: 'Fixture note', content: 'Generated content' }
  const select = vi.fn()
  const view = renderView(Sidebar2ListItem, {
    item, index: 4, href: '/notes/fixture-note', onToggleSelect: select,
  }, { VCheckbox: { render: () => h('button', { role: 'checkbox' }) }, FieldId })
  try {
    const ordinal = nodes(view.root).find(node => node.props.class === 'number')!
    expect(content(ordinal)).toBe('5')
    click(nodes(view.root).find(node => node.props.role === 'checkbox')!)
    expect(select).toHaveBeenCalledOnce()
    const raw = nodes(ordinal).find(node => node.props.class === 'nowrap')!
    if (developerMode) {
      click(raw.parent!)
      await flush()
      expect(JSON.parse(content(nodes(view.root).find(node => node.tag === 'pre')!))).toEqual(item)
    } else {
      expect(nodes(ordinal).some(node => node.tag === 'pre')).toBe(false)
      expect(raw.parent).toBe(ordinal)
    }
  } finally { view.unmount() }
})

it.each([true, false])('shows the update summary on click and raw data only in developer mode %s', async (developerMode) => {
  state.developerMode = developerMode
  const summary = 'Updated at: Dec 23, 2026, 13:00'
  const data = { id: 'fixture-note' }
  const component = { setup: () => () => h(RawDataPopup, { data, summary }, { default: () => h('button', 'Clock') }) }
  const view = renderView(component)
  try {
    const trigger = nodes(view.root).find(node => node.tag === 'button')!.parent!
    const popup = () => nodes(view.root).find(node => node.props.class === 'raw-summary')
    expect(popup()).toBeUndefined()
    click(trigger)
    await flush()
    expect(content(popup()!)).toBe(summary)
    const raw = nodes(view.root).find(node => node.tag === 'pre')
    if (developerMode) expect(JSON.parse(content(raw!))).toEqual(data)
    else expect(raw).toBeUndefined()
    click(trigger)
    await flush()
    expect(popup()).toBeUndefined()
  } finally { view.unmount() }
})
