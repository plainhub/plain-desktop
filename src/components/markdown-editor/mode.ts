import type { StateEffect } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

export function switchMode(view: EditorView, mode: StateEffect<unknown>) {
  const cursor = view.state.selection.main.head
  const caret = view.coordsAtPos(cursor)
  const viewport = view.scrollDOM.getBoundingClientRect()
  if (!caret || caret.top < viewport.top || caret.bottom > viewport.bottom) {
    view.dispatch({ effects: [mode, view.scrollSnapshot()] })
    return
  }
  view.dispatch({ effects: mode })
  const nextCaret = view.coordsAtPos(cursor)
  if (nextCaret) view.scrollDOM.scrollTop += nextCaret.top - caret.top
}
