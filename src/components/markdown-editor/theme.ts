import { EditorView } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as highlightTags } from '@lezer/highlight'

export const baseTheme = EditorView.theme({
  '&': { height: '100%' },
  '.cm-scroller': {
    overflow: 'auto',
    lineHeight: 'inherit',
    fontFamily: 'inherit',
  },
  '.cm-content': {
    padding: '0 var(--md-editor-padding, 0px) 64px',
    caretColor: 'var(--md-sys-color-primary)',
  },
  '.cm-placeholder': { color: 'var(--md-sys-color-on-surface-variant)' },
  '&.cm-focused': { outline: 'none' },
})

export const lightTheme = EditorView.theme({
  '.cm-selectionBackground': { backgroundColor: 'rgba(63, 81, 181, 0.18) !important' },
})

export const darkThemeOverride = EditorView.theme({
  '.cm-selectionBackground': { backgroundColor: 'rgba(190, 194, 255, 0.28) !important' },
})

const mdHighlightStyle = HighlightStyle.define([
  { tag: highlightTags.heading, color: 'var(--md-sys-color-on-surface)', textDecoration: 'none', fontWeight: '600' },
  { tag: highlightTags.link, color: 'var(--md-sys-color-primary)', textDecoration: 'none' },
])

export const mdHighlightExtensions = syntaxHighlighting(mdHighlightStyle)
