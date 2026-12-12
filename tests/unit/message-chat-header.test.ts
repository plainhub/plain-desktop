import { readFileSync } from 'node:fs'
import { h } from 'vue'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { expect, it, vi } from 'vitest'
import VDropdown from '@/components/base/VDropdown.vue'
import MessageChatHeader from '@/views/messages/MessageChatHeader.vue'
import { click, clientTemplate, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const filename = 'src/views/messages/MessageChatHeader.vue'
clientTemplate(MessageChatHeader, filename)
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')

it('allows the SMS notification warning to wrap inside the open dropdown', async () => {
  const { descriptor } = parse(readFileSync(filename, 'utf8'))
  const { code, errors } = compileStyle({ filename, id: 'header', source: descriptor.styles[0]!.content, preprocessLang: 'scss' })
  expect(errors).toEqual([])
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 320, innerHeight: 600 }))
  const view = renderView(
    MessageChatHeader,
    { name: 'Test', address: '', showNotificationWarning: true },
    { VDropdown, VIconButton: () => h('button') },
    element => Object.assign(element, { getBoundingClientRect: () => ({ right: 240, top: 8, bottom: 40, width: 288 }), scrollHeight: 120, offsetHeight: 120, clientHeight: 120 })
  )
  try {
    click(nodes(view.root).find(node => node.props.class === 'v-dropdown-trigger')!)
    await flush()
    const tip = nodes(view.portal).find(node => node.text === 'sms_notification_warning')!
    expect(tip.props.class).toBe('notification-warning-tip')
    const rule = code.match(/\.notification-warning-tip\s*\{([^}]*)\}/)?.[1]
    expect(rule).toContain('white-space: normal')
    expect(rule).toContain('overflow-wrap: anywhere')
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
