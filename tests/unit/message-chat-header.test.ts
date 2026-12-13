import { h } from 'vue'
import { expect, it } from 'vitest'
import MessageChatHeader from '@/views/messages/MessageChatHeader.vue'
import { click, clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

clientTemplate(MessageChatHeader, 'src/views/messages/MessageChatHeader.vue')

it('shows only navigation and conversation actions in the SMS header', () => {
  const actions: string[] = []
  const view = renderView(
    MessageChatHeader,
    {
      name: 'Test',
      address: '',
      onBack: () => actions.push('back'),
      onExport: () => actions.push('export'),
      onReview: () => actions.push('review'),
      onArchive: () => actions.push('archive'),
      onCall: () => actions.push('call'),
    },
    { VIconButton: () => h('button') }
  )
  try {
    const buttons = nodes(view.root).filter(node => node.tag === 'button')
    expect(buttons).toHaveLength(5)
    buttons.forEach(click)
    expect(actions).toEqual(['back', 'export', 'review', 'archive', 'call'])
  } finally {
    view.unmount()
  }
})
