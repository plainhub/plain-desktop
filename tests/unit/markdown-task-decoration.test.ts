import { expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import type { EditorView } from '@codemirror/view'
import { buildLiveDecorations } from '@/components/markdown-editor/decorations'
import { CheckboxWidget } from '@/components/markdown-editor/widgets'

vi.mock('@/plugins/i18n', () => ({ i18n: {} }))
vi.mock('@/lib/clipboard', () => ({}))
vi.mock('@/components/markdown-editor/images', () => ({}))

it('hides the entire bullet prefix before the task widget and keeps nested indentation', () => {
  const doc = '- [ ] First\n  - [x] Nested\n\nText'
  const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] })
  const view = { state, visibleRanges: [{ from: 0, to: doc.length }] } as EditorView
  const prefixes: string[] = []
  const classes: string[] = []
  const markers: string[] = []
  buildLiveDecorations(view).between(0, doc.length, (from, to, decoration) => {
    if (decoration.spec.widget instanceof CheckboxWidget) markers.push(doc.slice(from, to))
    else if (decoration.spec.class) classes.push(decoration.spec.class)
    else if (from === 0) prefixes.push(doc.slice(from, to))
  })
  expect(prefixes).toEqual(['- '])
  expect(markers).toEqual(['[ ]', '[x]'])
  expect(classes).toContain('cm-md-list-line cm-md-task-d2')
  expect(classes).not.toContain('cm-md-list-line cm-md-task-d1')
})

it('styles whole heading lines and paragraph gaps without shrinking blank lines inside code', () => {
  const doc = '# Sample\n\nParagraph\n\nTitle\n=====\n\n```\na\n\nb\n```'
  const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] })
  const view = { state, visibleRanges: [{ from: 0, to: doc.length }] } as EditorView
  const headings: number[] = []
  const gaps: number[] = []
  buildLiveDecorations(view).between(0, doc.length, (from, to, decoration) => {
    if (decoration.spec.class === 'cm-md-h1') {
      expect(from).toBe(to)
      headings.push(state.doc.lineAt(from).number)
    }
    if (decoration.spec.class === 'cm-md-gap') gaps.push(state.doc.lineAt(from).number)
  })
  expect(headings).toEqual([1, 5])
  expect(gaps).toEqual([2, 4, 7])
})

it('renders matched superscript and subscript tags in live editing without hiding code examples', () => {
  const doc = 'Start\n\nx<sup>[2](https://example.org)</sup> and H<sub>2</sub>O\n\n`<sup>code</sup>`'
  const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] })
  const view = { state, visibleRanges: [{ from: 0, to: doc.length }] } as EditorView
  const rendered: Array<[string, string]> = []
  buildLiveDecorations(view).between(0, doc.length, (from, to, decoration) => {
    if (decoration.spec.tagName === 'sup' || decoration.spec.tagName === 'sub') {
      rendered.push([decoration.spec.tagName, doc.slice(from, to)])
    }
  })
  expect(rendered.sort()).toEqual([['sub', '2'], ['sup', '[2](https://example.org)']])
})
