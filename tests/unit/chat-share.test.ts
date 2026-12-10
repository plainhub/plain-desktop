import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { click, clientTemplate, flush, nodes, renderView } from '../helpers/vue-node-renderer'
import ChatShare from '@/views/chat/ChatShare.vue'
import { openUrl } from '@/lib/browser'
import toast from '@/components/toaster'

const device = vi.hoisted(() => ({ localMode: false, addresses: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => device.localMode }))
vi.mock('@/lib/api/local-server', () => ({ readLocalAddresses: device.addresses }))
vi.mock('@/components/toaster', () => ({ default: vi.fn() }))

vi.mock('@/lib/browser', () => ({ openUrl: vi.fn() }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { clientId: 'owner', httpsPort: 8443 } }) }))
vi.mock('@/lib/api/api', () => ({ getApiBaseUrl: () => device.localMode ? 'http://localhost:8080' : 'http://device.local:8080' }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

clientTemplate(ChatShare, 'src/views/chat/ChatShare.vue')
beforeEach(() => { device.localMode = false })
afterEach(() => { vi.clearAllMocks() })

it.each([
  ['owner', '127.0.0.1', 8443, 'https://device.local:8443'],
  ['owner', 'old.example', 9443, 'https://device.local:8443'],
  ['other', 'peer.example', 9443, 'https://peer.example:9443'],
] as const)('opens the share on its owner (%s, %s)', (id, ip, port, origin) => {
  device.localMode = id === 'other'
  const content = { name: 'Folder', shareId: 'fixture', urlToken: 'fixture-token=', peerInfo: { id, ip, port } }
  const view = renderView(ChatShare, { data: { fromId: 'me', content } })
  try {
    click(nodes(view.root).find(node => node.props.class === 'share-card')!)
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(`${origin}/s/fixture#fixture-token=`)
    expect(device.addresses).not.toHaveBeenCalled()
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


it('opens an owned share on the current LAN address, not the stored loopback or internal API origin', async () => {
  device.localMode = true
  device.addresses.mockResolvedValueOnce(['192.0.2.14', '192.0.2.15'])
  const content = { name: 'Folder', shareId: 'fixture', urlToken: 'fixture-token=', peerInfo: { id: 'owner', ip: '127.0.0.1', port: 9443 } }
  const view = renderView(ChatShare, { data: { content } })
  try {
    click(nodes(view.root).find(node => node.props.class === 'share-card')!)
    await flush()
    expect(device.addresses).toHaveBeenCalledOnce()
    expect(openUrl).toHaveBeenCalledExactlyOnceWith('https://192.0.2.14:8443/s/fixture#fixture-token=')
  } finally {
    view.unmount()
  }
})

it.each(['missing', 'failed'])('does not open loopback if LAN address lookup is %s', async (result) => {
  device.localMode = true
  if (result === 'failed') device.addresses.mockRejectedValueOnce(new Error('Address lookup failed'))
  else device.addresses.mockResolvedValueOnce([])
  const content = { name: 'Folder', shareId: 'fixture', urlToken: 'fixture-token=', peerInfo: { id: 'owner', ip: '127.0.0.1', port: 8443 } }
  const view = renderView(ChatShare, { data: { content } })
  try {
    click(nodes(view.root).find(node => node.props.class === 'share-card')!)
    await flush()
    expect(openUrl).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledExactlyOnceWith('remote_access_addresses_unavailable', 'error')
  } finally {
    view.unmount()
  }
})
