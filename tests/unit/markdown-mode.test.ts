import { expect, it, vi } from 'vitest'
import { EditorState, StateEffect } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { switchMode } from '@/components/markdown-editor/mode'

it.each([0, 200, 480, 700])('keeps mode scrolling inside the editor with the caret at %ipx', (offset) => {
  const mode = StateEffect.reconfigure.of([])
  const snapshot = StateEffect.define<void>().of()
  const scrollDOM = { scrollTop: 320, getBoundingClientRect: () => ({ top: 100, bottom: 600 }) }
  let top = 100 + offset
  const dispatch = vi.fn(() => { top += 40 })
  const view = {
    state: EditorState.create({ doc: 'Note' }),
    scrollDOM,
    scrollSnapshot: () => snapshot,
    coordsAtPos: () => ({ top, bottom: top + 20 }),
    dispatch,
  }
  switchMode(view as unknown as EditorView, mode)
  const visible = offset <= 480
  expect(scrollDOM.scrollTop).toBe(visible ? 360 : 320)
  expect(dispatch).toHaveBeenCalledWith({ effects: visible ? mode : [mode, snapshot] })
})
