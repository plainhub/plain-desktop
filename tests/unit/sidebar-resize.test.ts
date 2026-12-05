import { expect, it, vi } from 'vitest'
import { useLeftSidebarResize, useRightSidebarResize } from '@/hooks/sidebar'

it.each([
  { side: 'left', resize: useLeftSidebarResize, grow: 80, shrink: -150 },
  { side: 'right', resize: useRightSidebarResize, grow: -80, shrink: 150 },
])('prevents text selection during $side sidebar resizing', ({ resize, grow, shrink }) => {
  const handle = new EventTarget()
  const pageText = new EventTarget()
  const window = new EventTarget()
  vi.stubGlobal('window', window)
  let width = 240
  const { resizeWidth } = resize(160, () => width, value => { width = value })
  handle.addEventListener('mousedown', resizeWidth)
  const mouse = (type: string, offset: number) => Object.assign(new Event(type, { cancelable: true }), { clientX: 300 + offset })

  try {
    expect(handle.dispatchEvent(mouse('mousedown', 0))).toBe(false)
    window.dispatchEvent(mouse('mousemove', grow))
    expect(width).toBe(320)
    window.dispatchEvent(mouse('mousemove', shrink))
    expect(width).toBe(160)
    window.dispatchEvent(mouse('mouseup', shrink))
    window.dispatchEvent(mouse('mousemove', grow))
    expect(width).toBe(160)
    expect(pageText.dispatchEvent(mouse('mousedown', grow))).toBe(true)
  } finally {
    window.dispatchEvent(mouse('mouseup', 0))
    vi.unstubAllGlobals()
  }
})
