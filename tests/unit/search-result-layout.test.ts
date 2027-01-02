import CollectionItemLayout from '@/components/CollectionItemLayout.vue'
import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import DocListItem from '@/views/docs/DocListItem.vue'
import Sidebar2ListItem from '@/components/Sidebar2ListItem.vue'
import GlobalSearchView from '@/views/search/GlobalSearchView.vue'
import { globalSearchKey, type GlobalSearch } from '@/hooks/global-search'
import { click, clientTemplate, content, fire, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-router', () => ({ useRouter: () => ({ resolve: ({ path }: { path: string }) => ({ href: path }) }) }))
const open = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open }) }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/views/docs/DocActionButtons.vue', () => ({ default: defineComponent({ setup: () => () => h('div', { 'data-doc-actions': true }) }) }))
vi.mock('@/components/OnlinePreviewIcon.vue', () => ({ default: defineComponent({ setup: () => () => h('span') }) }))

vi.mock('@/components/base/VListItem.vue', () => ({ default: defineComponent({ setup: () => () => h('li') }) }))

const filename = 'src/views/search/GlobalSearchView.vue'
const docFilename = 'src/views/docs/DocListItem.vue'
clientTemplate(CollectionItemLayout, 'src/components/CollectionItemLayout.vue')
clientTemplate(GlobalSearchView, filename)
clientTemplate(DocListItem, docFilename)
clientTemplate(Sidebar2ListItem, 'src/components/Sidebar2ListItem.vue')

it('spaces visible search groups consistently and reuses the document and sidebar result components', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('localStorage', { getItem: () => null })
  const device = { id: 'device', name: 'Test device', target: 'current' }
  const hits = (['images', 'videos', 'docs', 'feeds', 'notes'] as const).map(domain => ({
    domain, item: { id: domain, title: domain, path: '/' + domain, size: 0, updatedAt: '2026-11-21T00:00:00Z', durationMs: 0, feedId: 'feed', author: 'Author', publishedAt: '2026-11-21T00:00:00Z' },
  }))
  const otherDevice = { ...device, id: 'other' }
  const pages = ref(hits.map(hit => ({ domain: hit.domain, hits: [hit], total: hit.domain === 'videos' ? 2 : 1, loading: hit.domain === 'videos' })))
  const client = { url: () => '/media', thumbnailUrl: () => '/thumbnail' }
  const groups = ref([{ device, status: 'ready', pages, client }, { device: otherDevice, status: 'loading', pages: [] }])
  const search = {
    groups,
    targets: ref([device, otherDevice]), total: ref(hits.length), request: ref({}),
  } as unknown as GlobalSearch
  const view = renderView(defineComponent({
    setup() {
      provide(globalSearchKey, { search, sidebarCollapsed: ref(false) })
      return () => h(GlobalSearchView)
    },
  }), {}, { VCircularProgress: () => h('span', { role: 'progressbar' }), VTextButton: () => h('button'), ListItemPhone: () => null, VCheckbox: () => h('input'), FieldId: () => null, ItemTags: () => null })
  try {
    const all = nodes(view.root)
    const deviceGroups = all.find(node => node.props.class === 'scroll-content')!.children.filter(node => node.tag === 'section')
    const [ready, loading] = deviceGroups
    const childGroups = (parent: typeof view.root) => parent.children.filter(node => node.props.class === 'search-group')
    const groupedDevices = childGroups(ready!.parent!)
    expect(groupedDevices).toHaveLength(2)
    expect(groupedDevices[0]).toBe(ready)
    expect(groupedDevices[1]).toBe(loading)
    const resultGroups = childGroups(ready!)
    expect(resultGroups).toHaveLength(5)
    expect(resultGroups.slice(0, 3).map(group => group.children.find(node => node.tag === 'div')?.props.class)).toEqual(['media-grid', 'media-grid', 'main-list'])
    const tile = nodes(resultGroups[0]!).find(node => node.props.role === 'button')!
    expect(nodes(tile).some(node => node.tag === 'button')).toBe(false)
    click(tile)
    expect(open).toHaveBeenCalledOnce()
    for (const key of ['Enter', ' ']) {
      fire(tile, 'onKeydown', { key, target: tile, currentTarget: tile, preventDefault() {} })
    }
    expect(open).toHaveBeenCalledTimes(3)
    for (const [target, remote] of [['current', false], ['peer', true], ['managed', true], ['local', false]] as const) {
      groups.value[0]!.device.target = target
      click(tile)
      expect(open.mock.lastCall?.[1]).toEqual([
        expect.objectContaining({ path: '/images', remote }),
        expect.objectContaining({ path: '/videos', remote }),
      ])
    }
    groups.value[0]!.device.target = 'current'
    const pageSpinner = nodes(resultGroups[1]!).find(node => node.props.role === 'progressbar')
    expect(pageSpinner?.parent?.props.class).toBe('secondary-actions search-page-loading')
    const deviceSpinner = nodes(loading!).find(node => node.props.role === 'progressbar')
    expect(deviceSpinner?.parent?.props.class).toBe('top-app-bar search-device-loading')
    expect(deviceSpinner?.parent?.children[0]?.props.class).toBe('title')
    expect(resultGroups.slice(3).every(group => nodes(group).some(node => String(node.props.class).includes('sidebar2-item')))).toBe(true)
    const { descriptor } = parse(readFileSync(new URL(`../../${filename}`, import.meta.url), 'utf8'))
    const spacing = descriptor.styles[0]?.content ?? ''
    const { code } = compileStyle({ filename, id: 'data-v-search', source: spacing, scoped: true })
    expect(code).toMatch(/\.search-group\s*\+\s*\.search-group\[data-v-search\]\s*\{\s*margin-block-start:\s*16px/)
    expect(code).toMatch(/\.search-page-loading\[data-v-search\]\s*\{\s*justify-content:\s*center/)
    expect(code).toMatch(/\.search-device-loading\s+\.title\[data-v-search\]\s*\{\s*flex:\s*0 1 auto/)
    expect(all.filter(node => String(node.props.class).includes('doc-item') && String(node.props.class).includes('read-only'))).toHaveLength(1)
    const row = all.find(node => node.tag === 'section' && String(node.props.class).includes('doc-item'))!
    const lines = row.children.filter(node => node.tag === 'div').slice(1)
    expect(lines.map(node => node.props.class)).toEqual(['title', 'doc-path', 'subtitle nowrap'])
    expect(content(lines[0]!).trim()).toBe('docs')
    expect(content(lines[1]!)).toBe('/docs')
    expect(lines[2]!.children.filter(node => node.tag === 'span')).toHaveLength(2)
    const docStyles = parse(readFileSync(new URL(`../../${docFilename}`, import.meta.url), 'utf8')).descriptor.styles[0]!
    const { code: docCss, errors } = compileStyle({
      filename: docFilename, id: 'data-v-doc', source: docStyles.content, preprocessLang: 'scss',
    })
    expect(errors).toEqual([])
    expect(docCss).toMatch(/\.doc-item\.read-only \{[^}]*grid-template-areas: "icon title" "icon path" "icon subtitle"/)
    expect(docCss).toMatch(/\.doc-item\.read-only \.doc-path \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/)
    expect(all.filter(node => String(node.props.class).includes('sidebar2-item'))).toHaveLength(2)
    expect(all.filter(node => node.tag === 'a').map(node => node.props.href)).toEqual(['/feeds/feed/entries/feeds', '/notes/notes'])
    expect(all.some(node => node.tag === 'input' || node.props['data-doc-actions'])).toBe(false)

    pages.value[1]!.loading = false
    groups.value[1]!.status = 'offline'
    pages.value[2] = { domain: 'docs', hits: [], total: 0, loading: false }
    await nextTick()
    expect(childGroups(ready!)).toHaveLength(4)
    expect(nodes(ready!).find(node => node.props.class === 'secondary-actions')?.children.some(node => node.tag === 'button')).toBe(true)
    expect(nodes(loading!).some(node => node.props.role === 'progressbar')).toBe(false)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
