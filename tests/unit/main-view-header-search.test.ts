import { Capability } from '@/lib/data'
import { hasFeature } from '@/lib/feature'
import { expect, it } from 'vitest'
import { defineComponent, getCurrentInstance, h } from 'vue'
import { clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'

it.each([
  { group: 'screen_mirror', ready: false, pageSearch: false, visible: false },
  { group: 'screen_mirror', ready: true, pageSearch: false, visible: false },
  { group: 'terminal', ready: true, pageSearch: false, visible: true },
  { group: 'settings', ready: true, pageSearch: false, visible: true },
  { group: 'files', ready: true, pageSearch: true, visible: true },
])('header search visibility on $group (ready=$ready)', ({ group, ready, pageSearch, visible }) => {
  const route = { meta: { group } }
  const View = defineComponent({
    setup() {
      const instance = getCurrentInstance()!
      Object.defineProperty(instance.appContext.config.globalProperties, '$route', { value: route })
      return {
        Capability, hasFeature, app: { capabilities: ready ? [Capability.APP_UPDATES] : [] },
        DesktopUpdateButton: { render: () => h('button', { id: 'update' }) },
        route, appReady: ready, showHeaderSearch: pageSearch,
        isTauri: true, hasLeftSidebar: false, globalSearch: false, quickActions: [],
        errorMessage: '', localMode: true, hasNotifications: false, hasClipboard: false, hasPomodoro: false,
        store: { quick: '', quickContentWidth: 0 },
        HeaderSearch: { render: () => h('input', { type: 'search' }) },
        SearchDeviceDropdown: { render: () => null },
        BookmarkList: { render: () => h('div') },
        LayoutPanel: { render: () => h('main') },
      }
    },
  })
  const empty = { render: () => null }
  const { root, unmount } = renderView(clientTemplate(View, 'src/views/MainView.vue'), {}, {
    TauriTabBar: empty, AppRail: empty, RouterView: empty, Lightbox: empty,
    VModal: empty, VFilledButton: empty, VIconButton: empty, VCircularProgress: empty,
    FileTasks: empty, AudioPlayer: empty,
  })
  try {
    expect(nodes(root).some(node => node.tag === 'input' && node.props.type === 'search')).toBe(visible)
    const header = nodes(root).find(node => node.tag === 'header')!
    expect(nodes(header).some(node => node.props.id === 'update')).toBe(false)
    const title = nodes(header).find(node => node.tag === 'h1')
    if (group === 'terminal') {
      expect(content(title!)).toBe('page_title.terminal')
      expect(nodes(header).some(node => node.tag === 'input' && node.props.type === 'search')).toBe(true)
    } else {
      expect(title).toBeUndefined()
    }
  } finally {
    unmount()
  }
})
