import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import VBreadcrumb from '@/components/base/VBreadcrumb.vue'
import ListItemPhone from '@/components/base/ListItemPhone.vue'
import FileItemLayout from '@/views/files/FileItemLayout.vue'
import ShareView from '@/views/share/ShareView.vue'
import type { SharedFile, SharedInfo } from '@/lib/api/guest'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const guestFetch = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/guest', () => ({
  guestFetch,
  sharedInfoGQL: 'sharedInfo',
  sharedTokenToKey: () => new Uint8Array(32),
  getSharedFileUrl: () => '/fixture-thumbnail',
}))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { sharedId: 'fixture' }, hash: '#fixture' }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open: vi.fn() }) }))
vi.mock('@/lib/prefs/appearance', () => ({ get: () => 'en-US' }))

clientTemplate(ShareView, 'src/views/share/ShareView.vue')
clientTemplate(VBreadcrumb, 'src/components/base/VBreadcrumb.vue')
clientTemplate(FileItemLayout, 'src/views/files/FileItemLayout.vue')
clientTemplate(ListItemPhone, 'src/components/base/ListItemPhone.vue')

const folder: SharedFile = { name: 'Samples', relativePath: 'Samples', isDir: true, size: 0, mimeType: '', hasThumb: false }
const photo: SharedFile = { name: 'Sample.png', relativePath: 'Samples/Sample.png', isDir: false, size: 128, mimeType: 'image/png', hasThumb: true }

it.each([false, true])('renders share status before the path and uses file rows (compact: %s)', async (compact) => {
  const info: SharedInfo = {
    name: 'Archive', readOnly: true, expiresAt: '2030-06-20T18:00:00Z',
    requiresPassword: false, urlToken: 'fixture-token', entries: [folder, photo],
  }
  guestFetch.mockImplementation(async (_id, _key, _query, { relativePath }) => ({
    data: { sharedInfo: { ...info, entries: relativePath ? [photo] : info.entries } },
  }))
  const view = renderView(ShareView, {}, {
    FileItemLayout,
    ListItemPhone,
    FileThumb: { props: ['thumbUrl'], setup: (props) => () => h('img', { src: props.thumbUrl }) },
    LayoutPanel: { setup: (_, { slots }) => () => h('main', slots.default?.({ compact })) },
    VIconButton: { render: () => h('button') },
    VOutlinedButton: { render: () => h('button') },
    VCheckbox: { render: () => h('input', { type: 'checkbox' }) },
    FieldId: () => null,
    DownloadButton: { render: () => h('button', 'download') },
    FileAudioControls: () => null,
    OnlinePreviewIcon: () => null,
    Lightbox: () => null,
    VCircularProgress: () => null,
  }, (element) => {
    if (element.tag === 'audio') Object.assign(element, { removeEventListener() {} })
  })
  const classes = (name: string) => nodes(view.root).filter(node => String(node.props.class).split(' ').includes(name))
  const toolbarOrder = () => nodes(classes('top-app-bar')[0]!)
    .map(node => node.tag === 'nav' ? 'breadcrumb' : node.text)
    .filter(value => value === 'share_read_only' || value === 'share_expires_on' || value === 'breadcrumb')
  const rowClass = compact ? 'list-item-phone' : 'file-item'
  try {
    await flush()
    expect(toolbarOrder()).toEqual(['share_read_only', 'share_expires_on', 'breadcrumb'])
    const rows = classes(rowClass)
    expect(rows).toHaveLength(2)
    expect(rows.every(row => String(row.props.class).split(' ').includes('selectable-card'))).toBe(true)
    expect(content(rows[0]!)).toContain('folder')
    expect(content(rows[1]!)).toContain('128 B')
    expect(nodes(rows[1]!).find(node => node.tag === 'img')?.props.src).toBe('/fixture-thumbnail')
    expect(nodes(view.root).filter(node => node.tag === 'input')).toHaveLength(0)

    click(rows[0]!)
    await flush()
    expect(toolbarOrder()).toEqual(['share_read_only', 'share_expires_on', 'breadcrumb'])
    expect(content(classes('accessible-name').at(-1)!)).toBe(folder.name)
    expect(classes(rowClass)).toHaveLength(1)
    click(nodes(view.root).find(node => node.tag === 'a' && node.props.href === '#')!)
    await flush()
    expect(classes(rowClass)).toHaveLength(2)
  } finally {
    view.unmount()
  }
})
