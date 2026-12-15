import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { expect, it } from 'vitest'

const filename = 'src/views/chat/ChatSidebar.vue'
const source = readFileSync(new URL(`../../${filename}`, import.meta.url), 'utf8')
const { descriptor } = parse(source, { filename })
const template = descriptor.template!.content

function compileSidebarStyle() {
  const style = descriptor.styles[0]!
  const { code, errors } = compileStyle({
    filename, id: 'data-v-chat-sidebar', source: style.content, scoped: style.scoped, preprocessLang: 'scss',
  })
  expect(errors).toEqual([])
  return code
}

it('adds eight pixels only when the device list directly follows Local chat', () => {
  expect(compileSidebarStyle()).toMatch(/\.local-chat-nav\s*\+\s*\.peer-nav\[data-v-chat-sidebar\]\s*\{\s*margin-block-start:\s*8px;/)
  expect(template).toMatch(/<ul class="nav local-chat-nav">\s*<SidebarLocalListItem/)
  expect(template).toMatch(/<ul v-if="allPeers\.length > 0" class="nav peer-nav">\s*<SidebarPeerListItem/)
})

it('leaves four pixels between the Channel list and each adjacent chat list', () => {
  expect(template).toMatch(/<ul v-if="channels\.length > 0" class="nav channel-nav">\s*<SidebarChannelListItem/)
  expect(compileSidebarStyle()).toMatch(/\.local-chat-nav\s*\+\s*\.channel-nav\[data-v-chat-sidebar\],\s*\.channel-nav\s*\+\s*\.peer-nav\[data-v-chat-sidebar\]\s*\{\s*margin-block-start:\s*4px;/)
})
