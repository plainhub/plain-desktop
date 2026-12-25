import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ALL_FEATURES } from '../../src/views/app-rail/features'
import { iconComponent } from '../../build-support/svg-components'

it.each(['views/home/HomeSidebar.vue', 'components/TransferDropdown.vue', 'views/settings/SettingsBasicView.vue', 'views/developer/DeveloperLogsView.vue', 'components/WindowControls.vue', 'views/chat/ChatView.vue'])('resolves every icon in %s to a bundled SVG component', (component) => {
  const source = readFileSync(new URL('../../src/' + component, import.meta.url), 'utf8')
  const tags = [...source.matchAll(/<(i-(?:lucide|material-symbols)[:-][a-z0-9-]+)/g)].map(match => match[1])
  expect(tags.length).toBeGreaterThan(0)
  expect(tags.filter(tag => !iconComponent(tag))).toEqual([])
})

it('bundles the icons shared by the home cards and app rail', () => {
  expect(ALL_FEATURES.length).toBeGreaterThan(0)
  for (const { id, icon } of ALL_FEATURES) {
    expect(icon, id).toEqual(expect.objectContaining({
      name: expect.stringMatching(/^(lucide|material-symbols)-/),
      render: expect.any(Function),
    }))
  }
})

it('rejects missing icon tags instead of emitting empty custom elements', () => {
  expect(() => iconComponent('i-material-symbols:missing-fixture-icon')).toThrow('Unknown icon: material-symbols/missing-fixture-icon')
  expect(() => iconComponent('i-lucide:missing-fixture-icon')).toThrow('Unknown icon: lucide/missing-fixture-icon')
  expect(iconComponent('WindowControls')).toBeUndefined()
})
