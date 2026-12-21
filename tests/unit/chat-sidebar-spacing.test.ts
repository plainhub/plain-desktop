import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { expect, it } from 'vitest'

const filename = 'src/views/chat/ChatSidebar.vue'
const source = readFileSync(new URL(`../../${filename}`, import.meta.url), 'utf8')
const { descriptor } = parse(source, { filename })
const template = descriptor.template!.content

it('uses one list with eight-pixel gaps between all chats and within rows', () => {
  expect(template.match(/<ul\b/g)).toHaveLength(1)
  expect(template).toMatch(/<ul class="nav">[\s\S]*<SidebarLocalListItem[\s\S]*<SidebarChannelListItem[\s\S]*<SidebarPeerListItem[\s\S]*<\/ul>/)
  const style = descriptor.styles[0]!
  const { code, errors } = compileStyle({
    filename, id: 'data-v-chat-sidebar', source: style.content, scoped: style.scoped, preprocessLang: 'scss',
  })
  expect(errors).toEqual([])
  expect(code).toMatch(/\.nav\[data-v-chat-sidebar\],\s*\.nav > li\[data-v-chat-sidebar\]\s*\{\s*gap: 8px;/)
})
