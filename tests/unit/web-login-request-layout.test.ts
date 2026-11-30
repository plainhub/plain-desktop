import { compileStyle, parse } from '@vue/compiler-sfc'
import { expect, it, vi } from 'vitest'
import WebLoginRequests from '@/components/WebLoginRequests.vue'
import RequestVerificationCode from '@/components/RequestVerificationCode.vue'
import source from '@/components/WebLoginRequests.vue?raw'
import { clientTemplate, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'

const io = vi.hoisted(() => ({ subscribe: vi.fn() }))
vi.mock('@/lib/device/web-login-requests', () => ({ subscribeWebLoginRequests: io.subscribe, decideWebLogin: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

clientTemplate(WebLoginRequests, 'src/components/WebLoginRequests.vue')
clientTemplate(RequestVerificationCode, 'src/components/RequestVerificationCode.vue')

it('separates the details from the optional code in the desktop login approval', async () => {
  io.subscribe.mockReturnValue({ close: vi.fn() })
  const stub = { render: () => null }
  const view = renderView(WebLoginRequests, {}, {
    VModal: ModalShell, VListItem: stub, VFilledButton: stub, VOutlinedButton: stub,
  })
  try {
    const receive = io.subscribe.mock.calls[0]![0]
    receive({ clientId: 'fixture', request: {} })
    await flush()
    expect(nodes(view.root).some(node => node.tag === 'code')).toBe(false)

    receive({ clientId: 'fixture', request: { verificationCode: '12345678' } })
    await flush()
    const details = nodes(view.root).find(node => node.tag === 'ul')!
    const codeCard = nodes(view.root).find(node => node.tag === 'code')!.parent!
    expect(details.parent?.children[details.parent.children.indexOf(details) + 1]).toBe(codeCard)
    const layoutClass = String(codeCard.props.class).split(' ').find(name => name === 'login-verification-code')
    expect(layoutClass).toBeDefined()
    const { descriptor } = parse(source)
    const css = descriptor.styles.map(style => compileStyle({
      filename: 'WebLoginRequests.vue', source: style.content, scoped: style.scoped, id: 'data-v-test',
    }).code).join('\n')
    expect(css).toMatch(/\.login-verification-code\[data-v-test\]\s*\{\s*margin-block-start:\s*16px;/)
  } finally {
    view.unmount()
  }
})
