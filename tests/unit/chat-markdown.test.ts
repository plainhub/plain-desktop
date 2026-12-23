import { expect, it } from 'vitest'
import ChatMarkdown from '@/views/chat/ChatMarkdown.vue'
import { clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'
import { renderChatMarkdown } from '@/lib/chat/chat-markdown'

it('renders formatted captions without HTML, external images or unsafe destinations', () => {
  const html = renderChatMarkdown('**bold** [link](https://example.invalid) ![tracking](https://example.invalid/pixel.png) <img src="https://example.invalid/html.png"> [unsafe](javascript:alert%281%29) [local](file:///abc)')
  expect(html).toContain('<strong>bold</strong>')
  expect(html).toContain('href="https://example.invalid"')
  expect(html).not.toContain('<img')
  expect(html).not.toMatch(/href="(?:javascript|file):/)
  expect(html).not.toMatch(/<[^>]+\ssrc=/)
})

it('renders a message table in the shared Notes Markdown container', () => {
  const view = renderView(clientTemplate(ChatMarkdown, 'src/views/chat/ChatMarkdown.vue'), { text: '| Name | Size |\n| --- | --- |\n| Photo | 10 MB |' })
  try {
    const message = nodes(view.root).find(node => node.props.class?.includes('chat-markdown'))!
    expect(message.props.class.split(' ')).toContain('md-container')
    expect(message.props.innerHTML).toContain('<table>')
    expect(message.props.innerHTML).toContain('<td>10 MB</td>')
  } finally { view.unmount() }
})
