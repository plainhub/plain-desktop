import { afterEach, expect, it, vi } from 'vitest'
import { type EditorState } from '@codemirror/state'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import { clientTemplate, renderView } from '../helpers/vue-node-renderer'

const fake = vi.hoisted(() => ({
  posAtDOM: vi.fn(() => 2),
  dispatch: vi.fn(),
}))

// Retain CodeMirror's real state/parser/extensions, substituting its DOM view
// only. The component still mounts and registers its own DOM event listeners.
vi.mock('@codemirror/view', async importOriginal => {
  const real = await importOriginal<typeof import('@codemirror/view')>()
  class FixtureView {
    readonly state: EditorState
    constructor({ state }: { state: EditorState }) { this.state = state }
    posAtDOM = fake.posAtDOM
    dispatch = fake.dispatch
    focus() {}
    destroy() {}
  }
  Object.setPrototypeOf(FixtureView, real.EditorView)
  return { ...real, EditorView: FixtureView }
})
vi.mock('@/components/markdown-editor/decorations', () => ({ livePreviewPlugin: [] }))
vi.mock('@/plugins/i18n', () => ({ i18n: {} }))

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  ['#heading', false],
  ['https://example.invalid/owned', false],
  ['#heading', true],
  ['https://example.invalid/owned', true],
])('leaves CodeMirror in control when clicking %s (source=%s)', async (href, source) => {
  const open = vi.fn()
  vi.stubGlobal('window', { open })
  vi.stubGlobal('document', { documentElement: { classList: { contains: () => false } } })
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
  const listeners = new Map<string, (event: unknown) => unknown>()
  const view = renderView(clientTemplate(MarkdownEditor, 'src/components/MarkdownEditor.vue'), {
    modelValue: `[Link](${href})\n\n## Heading`, source,
  }, {}, element => {
    Object.assign(element, {
      addEventListener(type: string, listener: (event: unknown) => unknown) { listeners.set(type, listener) },
      removeEventListener(type: string) { listeners.delete(type) },
    })
  })
  try {
    const preventDefault = vi.fn()
    const link = {}
    await listeners.get('click')?.({ target: { closest: () => link }, preventDefault })
    expect(preventDefault).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(fake.dispatch).not.toHaveBeenCalled()
  } finally { view.unmount() }
})
