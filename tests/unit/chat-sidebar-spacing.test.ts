import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { expect, it } from 'vitest'

it('adds eight pixels only when the device list directly follows Local chat', () => {
  const filename = 'src/views/chat/ChatSidebar.vue'
  const source = readFileSync(new URL(`../../${filename}`, import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename })
  const template = descriptor.template!.content
  const style = descriptor.styles[0]!
  const { code, errors } = compileStyle({
    filename, id: 'data-v-chat-sidebar', source: style.content, scoped: style.scoped, preprocessLang: 'scss',
  })
  expect(errors).toEqual([])
  expect(code).toMatch(/\.local-chat-nav\s*\+\s*\.peer-nav\[data-v-chat-sidebar\]\s*\{\s*margin-block-start:\s*8px;/)
  expect(template).toMatch(/<ul class="nav local-chat-nav">\s*<SidebarLocalListItem/)
  expect(template).toMatch(/<ul v-if="allPeers\.length > 0" class="nav peer-nav">\s*<SidebarPeerListItem/)
})
