import { expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import router, { replacePath } from '@/plugins/router'
import MessagesSidebar from '@/views/messages/MessagesSidebar.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/plugins/router', async () => {
  const { ref } = await import('vue')
  return { default: { currentRoute: ref({ path: '/messages', query: {} }) }, replacePath: vi.fn() }
})
vi.mock('@/hooks/search', () => ({ useSearch: () => ({ parseQ: vi.fn() }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: unknown) => store }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({}) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ counter: ref({ messages: 3 }) }) }))
const trashCount = ref(12)
vi.mock('@/stores/sms', () => ({ useSmsStore: () => ({ trashCount, typesCount: ref(new Map()), fetchCounts: vi.fn() }) }))
vi.mock('@/components/SidebarListItem.vue', () => ({ default: { setup: (_, { slots }) => () => h('li', slots.end?.()) } }))
clientTemplate(MessagesSidebar, 'src/views/messages/MessagesSidebar.vue')

it('opens Trash immediately below All without highlighting both', async () => {
  const view = renderView(MessagesSidebar, {}, {
    LeftSidebar: { setup: (_, { slots }) => () => h('aside', slots.body?.()) },
    TagFilter: () => null,
  })
  try {
    const entries = () => nodes(view.root).filter(node => node.tag === 'li')
    expect(entries().slice(0, 2).map(node => node.props.title)).toEqual(['all', 'trash'])
    expect(content(entries()[1]!)).toBe('12')
    trashCount.value = 0
    await flush()
    expect(content(entries()[1]!)).toBe('0')
    click(entries()[1]!)
    expect(replacePath).toHaveBeenCalledWith({}, '/messages/trash')
    router.currentRoute.value = { ...router.currentRoute.value, path: '/messages/trash' }
    await flush()
    expect(entries().filter(node => node.props.active).map(node => node.props.title)).toEqual(['trash'])
  } finally {
    view.unmount()
  }
})
