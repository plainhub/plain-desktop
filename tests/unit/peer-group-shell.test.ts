import { h } from 'vue'
import { expect, it, vi } from 'vitest'
import PeerGroupShell from '@/components/PeerGroupShell.vue'
import { DeviceType } from '@/lib/status'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/components/DeviceTypeIcon.vue', () => ({ default: { render: () => h('span') } }))

clientTemplate(PeerGroupShell, 'src/components/PeerGroupShell.vue')

it.each([false, true])('keeps the item count before the chevron with clearable=%s', clearable => {
  const view = renderView({
    render: () => h(PeerGroupShell, { name: 'Peer', deviceType: DeviceType.PHONE, online: true, count: 12, clearable }, {
      actions: () => h('button', { class: 'direction-control' }),
    }),
  })
  try {
    const head = nodes(view.root).find(node => node.props.class === 'group-head')!
    expect(head.children.filter(child => child.tag !== '#comment').slice(-2).map(child => child.props.class))
      .toEqual(['g-count', 'chev'])
  } finally { view.unmount() }
})
