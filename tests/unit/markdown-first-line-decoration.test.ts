import { expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import type { EditorView } from '@codemirror/view'
import { buildLiveDecorations } from '@/components/markdown-editor/decorations'

vi.mock('@/plugins/i18n', () => ({ i18n: {} }))
vi.mock('@/lib/clipboard', () => ({}))
vi.mock('@/components/markdown-editor/images', () => ({}))

// Opening a note leaves the caret at position 0 while the editor is not focused.
function inspect(doc: string, hasFocus: boolean, anchor = 0) {
  const state = EditorState.create({ doc, selection: { anchor }, extensions: [markdown({ base: markdownLanguage })] })
  const view = { state, hasFocus, visibleRanges: [{ from: 0, to: doc.length }] } as EditorView
  const hidden: string[] = []
  const shownMarks: string[] = []
  buildLiveDecorations(view).between(0, doc.length, (from, to, decoration) => {
    const replace = decoration.spec.widget !== undefined || Object.keys(decoration.spec).length === 0
    if (replace) hidden.push(doc.slice(from, to))
    else if (decoration.spec.class === 'cm-md-mark') shownMarks.push(doc.slice(from, to))
  })
  return { hidden, shownMarks }
}

it('renders the first line markers when a note is opened without focusing the editor', () => {
  const doc = '# First heading\n\nSecond **bold** line\n\n## Third heading'
  const opened = inspect(doc, false)
  expect(opened.hidden).toEqual(expect.arrayContaining(['# ', '**', '## ']))
  expect(opened.shownMarks).toEqual([])
})

it('still reveals markers on the caret line while the editor is focused', () => {
  const doc = '# First heading\n\nSecond **bold** line\n\n## Third heading'
  const editing = inspect(doc, true)
  expect(editing.shownMarks).toEqual(['# '])
  expect(editing.hidden).not.toContain('# ')
  expect(editing.hidden).toEqual(expect.arrayContaining(['**', '## ']))
})
