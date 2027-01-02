import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import ContextSubMenu from '@/components/contextmenu/ContextSubMenu.vue'

vi.mock('@/lib/prefs/appearance', () => ({ get: () => 'en-US' }))

it('renders menu actions and translated scroll controls outside the app root', async () => {
  const items = [{ label: 'Fixture action', onClick() {} }]
  const position = { x: 20, y: 40 }
  const html = await renderToString(h(ContextSubMenu, {
    items, position, options: { ...position, items },
    globalData: { parentPosition: position, screenSize: { w: 800, h: 600 } },
  }))
  expect(html).toContain('Fixture action')
  expect(html).toContain('aria-label="Scroll up"')
  expect(html).toContain('aria-label="Scroll down"')
})
