import CollectionItemLayout from '@/components/CollectionItemLayout.vue'
import { expect, it, vi } from 'vitest'
import { h, reactive } from 'vue'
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
const route = reactive({ path: '/s/fixture', params: { sharedId: 'fixture' }, hash: '#fixture', query: {} as Record<string, string> })
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: ({ query }: { query: Record<string, string> }) => { route.query = query } }),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open: vi.fn() }) }))
vi.mock('@/lib/prefs/appearance', () => ({ get: () => 'en-US' }))

clientTemplate(CollectionItemLayout, 'src/components/CollectionItemLayout.vue')
clientTemplate(ShareView, 'src/views/share/ShareView.vue')
clientTemplate(VBreadcrumb, 'src/components/base/VBreadcrumb.vue')
clientTemplate(FileItemLayout, 'src/views/files/FileItemLayout.vue')
clientTemplate(ListItemPhone, 'src/components/base/ListItemPhone.vue')

const folder: SharedFile = { name: 'Samples', relativePath: '/Samples', isDir: true, size: 0, mimeType: '', hasThumb: false }
const nested: SharedFile = { ...folder, name: 'Reports', relativePath: '/Samples/Reports' }
const photo: SharedFile = { name: 'Sample.png', relativePath: '/Sample.png', isDir: false, size: 128, mimeType: 'image/png', hasThumb: true }

it.each([false, true])('renders share status, file rows, and directory navigation (compact: %s)', async (compact) => {
  route.query = {}
  const info: SharedInfo = {
    name: 'Archive', readOnly: true, expiresAt: '2030-06-20T18:00:00Z',
    requiresPassword: false, urlToken: 'fixture-token', entries: [folder, photo],
  }
  const directories = new Map<string | null, SharedFile[]>([
    [null, info.entries],
    [folder.relativePath, [nested]],
    [nested.relativePath, [{ ...photo, relativePath: '/Samples/Reports/Sample.png' }]],
  ])
  guestFetch.mockClear().mockImplementation(async (_id, _key, _query, { relativePath }) => ({
    data: { sharedInfo: { ...info, entries: directories.get(relativePath) } },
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
  const pathNames = () => classes('accessible-name').map(content)
  const separatorCount = () => classes('separator').length
  const pathLink = (name: string) => nodes(classes('breadcrumb')[0]!).find(node =>
    node.tag === 'a' && nodes(node).some(child => child.props.class === 'accessible-name' && content(child) === name),
  )!
  const toolbarOrder = () => nodes(classes('top-app-bar')[0]!)
    .map(node => node.tag === 'nav' ? 'breadcrumb' : node.text)
    .filter(value => value === 'share_read_only' || value === 'share_expires_on' || value === 'breadcrumb')
  const rowClass = compact ? 'list-item-phone' : 'file-item'
  try {
    await flush()
    expect(toolbarOrder()).toEqual(['share_read_only', 'share_expires_on', 'breadcrumb'])
    expect(pathNames()).toEqual(['Archive'])
    expect(separatorCount()).toBe(0)
    const rows = classes(rowClass)
    expect(rows).toHaveLength(2)
    expect(rows.every(row => String(row.props.class).split(' ').includes('selectable-card'))).toBe(true)
    expect(content(rows[0]!)).toContain('folder')
    expect(content(rows[1]!)).toContain('128 B')
    expect(nodes(rows[1]!).find(node => node.tag === 'img')?.props.src).toBe('/fixture-thumbnail')
    expect(nodes(view.root).filter(node => node.tag === 'input')).toHaveLength(0)

    const openFolder = nodes(rows[0]!).find(node => node.tag === 'button' && node.props['aria-label'] === 'Samples')
    expect(openFolder).toBeDefined()
    click(rows[0]!)
    await flush()
    expect(toolbarOrder()).toEqual(['share_read_only', 'share_expires_on', 'breadcrumb'])
    expect(separatorCount()).toBe(1)
    expect(pathNames()).toEqual(['Archive', 'Samples'])
    expect(classes(rowClass)).toHaveLength(1)

    click(classes(rowClass)[0]!)
    await flush()
    expect(pathNames()).toEqual(['Archive', 'Samples', 'Reports'])
    expect(separatorCount()).toBe(2)

    click(pathLink('Samples'))
    await flush()
    expect(pathNames()).toEqual(['Archive', 'Samples'])

    click(pathLink('Archive'))
    await flush()
    expect(pathNames()).toEqual(['Archive'])
    click(classes(rowClass)[0]!)
    await flush()
    click(nodes(classes('title')[0]!).find(node => node.tag === 'button')!)
    await flush()
    expect(pathNames()).toEqual(['Archive'])
    expect(separatorCount()).toBe(0)
    expect(classes(rowClass)).toHaveLength(2)
    expect(guestFetch.mock.calls.map(call => call[3].relativePath)).toEqual([
      null, '/Samples', '/Samples/Reports', '/Samples', null, '/Samples', null,
    ])
  } finally {
    view.unmount()
  }
})
