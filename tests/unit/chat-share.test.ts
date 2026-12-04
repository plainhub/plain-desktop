import { afterEach, expect, it, vi } from 'vitest'
import { click, clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'
import ChatShare from '@/views/chat/ChatShare.vue'
import { openUrl } from '@/lib/browser'

vi.mock('@/lib/browser', () => ({ openUrl: vi.fn() }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { clientId: 'owner', httpsPort: 8443 } }) }))
vi.mock('@/lib/api/api', () => ({ getApiBaseUrl: () => 'http://device.local:8080' }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

clientTemplate(ChatShare, 'src/views/chat/ChatShare.vue')
afterEach(() => { vi.clearAllMocks() })

it.each([
  ['owner', '127.0.0.1', 8443, 'https://device.local:8443'],
  ['owner', 'old.example', 9443, 'https://device.local:8443'],
  ['other', 'peer.example', 9443, 'https://peer.example:9443'],
] as const)('opens the share on its owner (%s, %s)', (id, ip, port, origin) => {
  const content = { name: 'Folder', shareId: 'fixture', urlToken: 'fixture-token=', peerInfo: { id, ip, port } }
  const view = renderView(ChatShare, { data: { fromId: 'me', content } })
  try {
    click(nodes(view.root).find(node => node.props.class === 'share-card')!)
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(`${origin}/s/fixture#fixture-token=`)
  } finally {
    view.unmount()
  }
})

it('does not open an incomplete share', () => {
  const content = { name: 'Folder', shareId: 'fixture', urlToken: '', peerInfo: { id: 'owner', ip: '127.0.0.1', port: 8443 } }
  const view = renderView(ChatShare, { data: { content } })
  try {
    click(nodes(view.root).find(node => node.props.class === 'share-card')!)
    expect(openUrl).not.toHaveBeenCalled()
  } finally {
    view.unmount()
  }
})
