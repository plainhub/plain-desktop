import { expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { createRenderer, h, nextTick, reactive, ssrContextKey } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'

const fixture = vi.hoisted(() => ({ target: null as any, local: false }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => fixture.local }))
vi.mock('@/views/home/HomeDeviceHeader.vue', () => ({ default: { render: () => null } }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => fixture.target }))
vi.mock('@/plugins/router', () => ({
  default: { currentRoute: { value: { path: '/settings/device-info', meta: { group: 'home' } } } },
}))
import HomeSidebar from '@/views/home/HomeSidebar.vue'
import source from '@/views/home/HomeSidebar.vue?raw'

const { descriptor } = parse(source)
const template = compileTemplate({
  source: descriptor.template!.content,
  filename: 'HomeSidebar.vue',
  id: 'home-sidebar',
  compilerOptions: {
    mode: 'function', prefixIdentifiers: true,
    bindingMetadata: compileScript(descriptor, { id: 'home-sidebar' }).bindings,
    isCustomElement: tag => tag.startsWith('i-lucide:'),
  },
})
HomeSidebar.render = new Function('Vue', template.code)(Vue)

type Node = { children: Node[]; props: Record<string, unknown>; parent?: Node }
const node = (): Node => ({ children: [], props: {} })
function remove(child: Node) {
  const siblings = child.parent?.children
  if (siblings) siblings.splice(siblings.indexOf(child), 1)
  child.parent = undefined
}
const renderer = createRenderer<Node, Node>({
  querySelector: node,
  insert(child, parent, anchor) {
    remove(child)
    child.parent = parent
    parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, child)
  },
  remove, createElement: node, createText: node, createComment: node,
  setText: vi.fn(), setElementText: vi.fn(), parentNode: child => child.parent ?? null,
  nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null,
  patchProp: (element, key, _old, value) => { element.props[key] = value },
})
function titles(root: Node): unknown[] {
  return [root.props.title, ...root.children.flatMap(titles)].filter(Boolean)
}

function mountSidebar() {
  const app = renderer.createApp(HomeSidebar)
  app.component('LeftSidebar', { setup: (_, { slots }) => () => h('aside', slots.body?.()) })
  app.component('SidebarListItem', { props: ['title', 'active'], setup: props => () => h('li', { title: props.title }) })
  app.config.globalProperties.$t = (key: string) => key
  app.provide(ssrContextKey, { modules: new Set() })
  const root = node()
  app.mount(root)
  return { app, root }
}

it('shows logs regardless of developer mode and preserves database and prefs gates', async () => {
  fixture.target = reactive({ app: { developerMode: false, debug: false } })
  const { app, root } = mountSidebar()
  try {
    for (const [enabled, debug] of [[false, false], [false, true], [true, false], [false, false]]) {
      fixture.target.app.developerMode = enabled
      fixture.target.app.debug = debug
      await nextTick()
      const visible = titles(root)
      expect(visible[0]).toBe('page_title.home')
      expect(visible).toContain('device_info')
      expect(visible).toContain('events')
      for (const entry of ['developer.prefs', 'developer.database']) {
        expect(visible.includes(entry)).toBe(enabled)
      }
      expect(visible).toContain('developer.logs')
      expect(visible).not.toContain('basic_settings.title')
    }
  } finally { app.unmount() }
  fixture.local = true
  const { app: localApp, root: localRoot } = mountSidebar()
  try { expect(titles(localRoot).slice(0, 2)).toEqual(['page_title.home', 'basic_settings.title']) } finally { localApp.unmount(); fixture.local = false }
})
