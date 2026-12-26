import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VSelect from '@/components/base/VSelect.vue'
import AddBookmarksModal from '@/views/bookmarks/AddBookmarksModal.vue'
import EditBookmarkModal from '@/views/bookmarks/EditBookmarkModal.vue'
import { click, clientTemplate, content, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: vi.fn() }))
vi.mock('@/lib/api/mutation', () => ({
  addBookmarksGQL: '',
  updateBookmarkGQL: '',
  initMutation: () => ({ mutate: vi.fn(), loading: ref(false), onDone: vi.fn() }),
}))

for (const [component, path] of [
  [VDropdown, 'components/base/VDropdown.vue'],
  [VSelect, 'components/base/VSelect.vue'],
  [AddBookmarksModal, 'views/bookmarks/AddBookmarksModal.vue'],
  [EditBookmarkModal, 'views/bookmarks/EditBookmarkModal.vue'],
] as const) clientTemplate(component, `src/${path}`)

const stub = { render: () => null }
const components = { VDropdown, VSelect, VModal: ModalShell, VTextField: stub, VOutlinedButton: stub, VFilledButton: stub }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each([
  { modal: EditBookmarkModal, title: 'Edit Bookmark', left: '40px', width: '360px' },
  { modal: AddBookmarksModal, title: 'Add Bookmarks', left: '40px', width: undefined },
])('anchors the $title group menu to its trigger', async ({ modal, left, width }) => {
  const groups = [{ id: 'reading', name: 'Reading' }]
  const props = modal === EditBookmarkModal
    ? { groups, bookmark: { id: 'bookmark', title: 'Example', url: 'https://example.com', groupId: 'reading' } }
    : { groups, defaultGroupId: 'reading' }

  const view = renderView(modal, props, components, element => Object.assign(element, {
    scrollHeight: 72,
    offsetHeight: 72,
    clientHeight: 72,
    getBoundingClientRect() {
      const classes = element.props.class as string | undefined
      if (classes?.includes('v-dropdown-portal')) return { width: 120 }
      const fullWidth = classes?.includes('is-block') || element.parent?.props.class?.includes('is-block')
      const width = classes?.includes('v-dropdown-container') || fullWidth ? 360 : 120
      return { left: 40, right: 40 + width, width, top: 160, bottom: 216 }
    },
  }))

  try {
    const trigger = nodes(view.root).find(node => node.tag === 'button')!
    expect(content(trigger)).toBe('Reading')
    click(trigger.parent!)
    await flush()

    const menu = nodes(view.portal).find(node => node.props.class?.includes('v-dropdown-portal'))!
    expect(menu.props.style).toMatchObject({ left, top: '224px' })
    expect(menu.props.style.width).toBe(width)
    const choices = nodes(menu).filter(node => node.props.class?.includes('dropdown-item'))
    expect(choices.map(node => node.tag)).toEqual(['button', 'button'])
    expect(choices.find(node => content(node) === 'Reading')?.props['aria-pressed']).toBe(true)
    click(choices.find(node => content(node) === 'ungrouped')!)
    await flush()

    expect(content(trigger)).toBe('ungrouped')
    expect(nodes(view.portal)).not.toContain(menu)
  } finally {
    view.unmount()
  }
})
