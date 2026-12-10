import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import FolderShareModal from '@/views/chat/components/FolderShareModal.vue'
import { clientTemplate, click, content, fire, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/modal', () => ({ Modal: { EVENT_PROMPT: 'prompt' } }))
clientTemplate(FolderShareModal, 'src/views/chat/components/FolderShareModal.vue')

it('uses the folder name and seven days by default and lets the sender edit both', async () => {
  const confirm = vi.fn()
  const view = renderView(FolderShareModal, { path: 'C:\\Shared\\Reports', onPrompt: confirm }, {
    VModal: ModalShell,
    VListItem: { render: () => h('div') },
    VTextField: { render: () => h('input') },
    VChipSet: { setup(_, { slots }) { return () => h('div', slots.default?.()) } },
    VFilterChip: { render: () => h('button') },
    VTextButton: { render: () => h('button') },
    VFilledButton: { setup(_, { slots }) { return () => h('button', slots.default?.()) } },
  })
  try {
    const name = nodes(view.root).find(node => node.tag === 'input')!
    const buttons = () => nodes(view.root).filter(node => node.tag === 'button' && node.props.label?.startsWith('share_expiry_'))
    const send = nodes(view.root).find(node => node.tag === 'button' && content(node) === 'send_to_chat')!
    expect(name.props.modelValue).toBe('Reports')
    expect(buttons()).toHaveLength(5)
    expect(buttons().find(button => button.props['aria-pressed'])?.props.label).toBe('share_expiry_7d')
    expect(confirm).not.toHaveBeenCalled()
    click(send)
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ type: 'send', name: 'Reports', expiryHours: 168 })
    fire(name, 'onUpdate:modelValue', '  Team reports  ')
    click(buttons().find(button => button.props.label === 'share_expiry_never')!)
    await flush()
    expect(buttons().find(button => button.props['aria-pressed'])?.props.label).toBe('share_expiry_never')
    const folder = nodes(view.root).find(node => node.props['aria-label'] === 'select_folder')!
    expect(folder.props.role).toBe('button')
    expect(folder.props.tabindex).toBe('0')
    click(folder)
    expect(confirm).toHaveBeenLastCalledWith({ type: 'reselect', name: '  Team reports  ', expiryHours: 0 })
    click(send)
    expect(confirm).toHaveBeenLastCalledWith({ type: 'send', name: 'Team reports', expiryHours: 0 })
  } finally {
    view.unmount()
  }
})
