import { createPinia, setActivePinia } from 'pinia'
import LeftSidebar from '@/components/LeftSidebar.vue'
import { useMainStore } from '@/stores/main'
import { clientTemplate, renderView, flush } from '../helpers/vue-node-renderer'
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
  const mouse = (type: string, offset: number) => Object.assign(new Event(type, { cancelable: true }), { button: 0, buttons: 1, clientX: 300 + offset })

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

it.each(['blur', 'release outside'])('ends a right sidebar drag on %s', reason => {
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  let width = 400
  const { resizeWidth } = useRightSidebarResize(300, () => width, value => { width = value })
  const handle = new EventTarget()
  handle.addEventListener('mousedown', resizeWidth)
  try {
    handle.dispatchEvent(Object.assign(new Event('mousedown'), { clientX: 800, button: 0, buttons: 1 }))
    target.dispatchEvent(Object.assign(new Event('mousemove'), { clientX: 780, buttons: 1 }))
    expect(width).toBe(420)
    if (reason === 'blur') target.dispatchEvent(new Event('blur'))
    else target.dispatchEvent(Object.assign(new Event('mousemove'), { clientX: 760, buttons: 0 }))
    target.dispatchEvent(Object.assign(new Event('mousemove'), { clientX: 740, buttons: 1 }))
    expect(width).toBe(420)
  } finally {
    target.dispatchEvent(new Event('mouseup'))
    vi.unstubAllGlobals()
  }
})

it('keeps the shared sidebar at its layout width while collapsing', async () => {
  setActivePinia(createPinia())
  const store = useMainStore()
  const view = renderView(clientTemplate(LeftSidebar, 'src/components/LeftSidebar.vue'))
  try {
    const panel = view.root.children[0]!
    expect(store.sidebarWidth).toBe(240)
    store.miniSidebar = true
    await flush()
    expect(panel.props.inert).toBe(true)
    expect(panel.props.style['--sidebar-width']).toBe('240px')
    store.miniSidebar = false
    await flush()
    expect(panel.props.inert).toBe(false)
    expect(panel.props.style['--sidebar-width']).toBe('240px')
  } finally { view.unmount() }
})
