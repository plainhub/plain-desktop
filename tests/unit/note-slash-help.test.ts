import { expect, it, vi } from 'vitest'
import { h, nextTick, ref } from 'vue'
import MarkdownContent from '@/components/MarkdownContent.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import NoteEditView from '@/views/notes/NoteEditView.vue'
import NoteModeToggle from '@/views/notes/NoteModeToggle.vue'
import { click, clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open: vi.fn() }) }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'note-1' } }) }))

const viewMode = ref('editor')
vi.mock('@/hooks/note-edit', () => ({
  useNoteEdit: () => ({
    id: ref('note-1'), content: ref('# Synthetic note'), markdown: ref('<h1>Synthetic note</h1>'), viewMode,
    setViewMode: (mode: string) => { viewMode.value = mode },
  }),
}))
vi.mock('@/components/MarkdownEditor.vue', () => ({ default: {
  props: { modelValue: String, source: Boolean, autofocus: Boolean },
  setup: (props: { modelValue?: string }) => () => h('div', { class: 'test-editor' }, props.modelValue),
} }))

it('shows slash command help from the note top bar except in reading mode', async () => {
  clientTemplate(MarkdownContent, 'src/components/MarkdownContent.vue')
  clientTemplate(NoteModeToggle, 'src/views/notes/NoteModeToggle.vue')
  const component = clientTemplate(NoteEditView, 'src/views/notes/NoteEditView.vue')
  const view = renderView(component, {}, {
    MarkdownEditor,
    VIconButton: { render: () => h('button') },
    VDropdown: { props: ['modelValue'], setup: (_: unknown, { slots }: any) => () => h('div', { class: 'test-dropdown' }, [slots.trigger?.(), slots.default?.()]) },
    ItemTags: { render: () => null }, FieldId: { render: () => null }, TagRelationsDropdown: { render: () => null },
    VCircularProgress: { render: () => null }, RawDataPopup: { setup: (_: unknown, { slots }: any) => () => h('div', slots.default?.()) },
  })
  const all = () => nodes(view.root)
  const helpButton = () => all().find(node => node.tag === 'button' && node.props['aria-label'] === 'note_slash_help.label')
  const helpText = () => all().find(node => node.props.class === 'note-slash-help')
  const select = async (label: string) => {
    click(all().find(node => node.tag === 'button' && node.props['aria-label'] === label)!)
    await nextTick()
  }
  try {
    const actions = all().find(node => node.props.class === 'actions')!
    expect(nodes(actions).indexOf(helpButton()!)).toBeLessThan(nodes(actions).findIndex(node => node.props.class?.split(' ').includes('note-mode-actions')))
    expect(helpButton()!.props['aria-expanded']).toBe(false)
    expect(content(helpText()!)).toContain('note_slash_help.insert')
    expect(content(helpText()!)).toContain('note_slash_help.filter')
    await select('markdown_source')
    expect(helpButton()).toBeDefined()
    await select('note_reading')
    expect(helpButton()).toBeUndefined()
    await select('editor_view')
    expect(helpButton()).toBeDefined()
  } finally { view.unmount() }
})

const locales = import.meta.glob<{ default: Record<string, any> }>('../../src/locales/*/index.ts')

it('translates the note slash help in every supported locale', async () => {
  const entries = Object.entries(locales)
  expect(entries.length).toBe(18)
  for (const [path, load] of entries) {
    const { default: messages } = await load()
    for (const key of ['label', 'insert', 'filter']) expect(messages.note_slash_help?.[key], `${path} ${key}`).toBeTruthy()
    expect(messages.note_slash_help.insert, path).toContain('/')
  }
})
