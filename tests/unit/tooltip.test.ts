import { afterEach, expect, it, vi } from 'vitest'
import { createApp, type DirectiveBinding, type ObjectDirective, type VNode } from 'vue'
import tooltip from '@/plugins/tooltip'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([
  { triggerWidth: 20, tooltipWidth: 160, left: '12px', clientWidth: 180 },
  { triggerWidth: 200, tooltipWidth: 20, left: '190px' },
  { triggerWidth: 20, tooltipWidth: 100, left: '60px' },
  { triggerWidth: 40, tooltipWidth: 100, left: '70px', triggerTop: 444, triggerHeight: 40, clientHeight: 500, top: '409px' },
  { triggerWidth: 40, tooltipWidth: 100, left: '70px', triggerTop: 470, triggerHeight: 22, clientHeight: 500, top: '435px' },
  { triggerWidth: 40, tooltipWidth: 100, left: '70px', triggerTop: 8, triggerHeight: 20, clientHeight: 70, top: '35px' },
])('positions a $tooltipWidth px tooltip within the viewport for a $triggerWidth px trigger', ({ triggerWidth, tooltipWidth, left, clientWidth = 800, triggerTop = 50, triggerHeight = 24, clientHeight = 600, top = '82px' }) => {
  vi.useFakeTimers()
  const tip = { style: {} as CSSStyleDeclaration, getBoundingClientRect: () => ({ width: tooltipWidth, height: 27 }) }
  vi.stubGlobal('document', { documentElement: { clientWidth, clientHeight }, createElement: () => tip, body: { appendChild: vi.fn() }, getElementsByClassName: () => [] })
  const listeners = new Map<string, () => void>()
  const element = {
    tagName: 'SPAN',
    getBoundingClientRect: () => ({ x: 100, y: triggerTop, top: triggerTop, left: 100, bottom: triggerTop + triggerHeight, width: triggerWidth }),
    addEventListener: (event: string, callback: () => void) => listeners.set(event, callback),
    removeEventListener: (event: string) => listeners.delete(event),
  } as unknown as HTMLElement
  const app = createApp({})
  app.use(tooltip)
  const directive = app.directive('tooltip') as ObjectDirective
  const binding = { value: 'Tip' } as DirectiveBinding
  const vnode = {} as VNode
  directive.mounted!(element, binding, vnode, null)
  try {
    listeners.get('mouseenter')!()
    vi.advanceTimersByTime(600)
    expect(tip.style.left).toBe(left)
    expect(tip.style.top).toBe(top)
  } finally {
    directive.unmounted!(element, binding, vnode, null)
  }
})
