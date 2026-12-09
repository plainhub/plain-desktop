import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { iconComponent } from '../../build-support/svg-components'

it.each(['views/settings/SettingsSidebar.vue', 'components/TransferDropdown.vue', 'views/settings/SettingsBasicView.vue', 'views/developer/DeveloperLogsView.vue', 'views/home/HomeView.vue'])('resolves every icon in %s to a bundled SVG component', (component) => {
  const source = readFileSync(new URL('../../src/' + component, import.meta.url), 'utf8')
  const tags = [...source.matchAll(/<(i-(?:lucide|material-symbols)[:-][a-z0-9-]+)/g)].map(match => match[1])
  expect(tags.length).toBeGreaterThan(0)
  expect(tags.filter(tag => !iconComponent(tag))).toEqual([])
})
