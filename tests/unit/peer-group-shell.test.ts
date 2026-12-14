import { h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import PeerGroupShell from '@/components/PeerGroupShell.vue'
import { DeviceType } from '@/lib/status'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/components/DeviceTypeIcon.vue', () => ({ default: { render: () => h('span') } }))

clientTemplate(PeerGroupShell, 'src/components/PeerGroupShell.vue')

it('confirms within the selected group and disarms when that device goes offline', async () => {
  const online = ref(true)
  const clear = vi.fn(), clearOther = vi.fn()
  const button = { render: function (this: any) { return h('button', this.$slots.default()) } }
  const view = renderView({
    render: () => [h(PeerGroupShell, { name: 'Phone', deviceType: DeviceType.PHONE, online: online.value, count: 12, clearable: true, clearPrompt: 'Clear Phone?', onClear: clear }),
      h(PeerGroupShell, { name: 'Other', deviceType: DeviceType.PHONE, online: true, count: 1, clearable: true, clearPrompt: 'Clear Other?', onClear: clearOther })],
  }, {}, { 'v-text-button': button, 'v-filled-button': button })
  try {
    const card = () => nodes(view.root).find(n => n.props.class?.toString().startsWith('peer-group'))!
    const header = () => nodes(card()).find(n => n.props.class === 'group-head')!
    const clearButton = () => nodes(header()).find(n => n.props['aria-label'] === 'clear_list')
    const buttonWith = (label: string) => nodes(card()).find(n => n.tag === 'button' && content(n) === label)!
    expect(header().children.filter(n => n.tag !== '#comment').slice(-3).map(n => n.props.class))
      .toEqual(['g-count', 'btn-icon', 'chev'])
    click(header())
    await flush()
    click(clearButton()!)
    await flush()
    expect(clear).not.toHaveBeenCalled()
    expect(content(card())).toContain('Clear Phone?')
    expect(content(view.root)).not.toContain('Clear Other?')
    expect(nodes(view.root).some(n => n.tag === 'dialog' || n.props.role === 'dialog')).toBe(false)
    click(buttonWith('cancel'))
    await flush()
    expect(content(card())).not.toContain('Clear Phone?')
    expect(clear).not.toHaveBeenCalled()
    click(clearButton()!)
    await flush()
    online.value = false
    await flush()
    expect(clearButton()).toBeUndefined()
    expect(content(card())).not.toContain('Clear Phone?')
    online.value = true
    await flush()
    expect(content(card())).not.toContain('Clear Phone?')
    click(clearButton()!)
    await flush()
    click(buttonWith('clear_list'))
    await flush()
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clearOther).not.toHaveBeenCalled()
  } finally { view.unmount() }
})
