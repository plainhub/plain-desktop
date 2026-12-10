import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import ShareOptionsModal from '@/components/ShareOptionsModal.vue'
import { clientTemplate, click, content, fire, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/modal', () => ({ Modal: { EVENT_PROMPT: 'prompt' } }))
clientTemplate(ShareOptionsModal, 'src/components/ShareOptionsModal.vue')

const components = {
  VModal: ModalShell,
  VListItem: { render: () => h('div') },
  VTextField: { render: () => h('input') },
  VChipSet: { setup(_, { slots }) { return () => h('div', slots.default?.()) } },
  VFilterChip: { render: () => h('button') },
  VTextButton: { setup(_, { slots }) { return () => h('button', slots.default?.()) } },
  VFilledButton: { setup(_, { slots }) { return () => h('button', slots.default?.()) } },
}

it('uses the folder name and seven days by default and lets the sender edit both', async () => {
  const confirm = vi.fn()
  const view = renderView(ShareOptionsModal, { path: 'C:\\Shared\\Reports', onPrompt: confirm }, components)
  try {
    const name = nodes(view.root).find(node => node.tag === 'input')!
    const buttons = () => nodes(view.root).filter(node => node.tag === 'button' && node.props.label?.startsWith('share_expiry_'))
    const send = nodes(view.root).find(node => node.tag === 'button' && content(node) === 'send_to_chat')!
    expect(name.props.modelValue).toBe('Reports')
    expect(buttons()).toHaveLength(5)
    expect(buttons().find(button => button.props['aria-pressed'])?.props.label).toBe('share_expiry_7d')
    expect(confirm).not.toHaveBeenCalled()
    click(send)
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ type: 'confirm', name: 'Reports', expiryHours: 168 })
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
    expect(confirm).toHaveBeenLastCalledWith({ type: 'confirm', name: 'Team reports', expiryHours: 0 })
  } finally {
    view.unmount()
  }
})

it('prepopulates the file name and Never, and cancel returns no draft', () => {
  const confirm = vi.fn()
  const view = renderView(ShareOptionsModal, { path: '/fixtures/notes.txt', file: true, onPrompt: confirm }, components)
  try {
    const find = (label: string) => nodes(view.root).find(node => node.tag === 'button' && content(node) === label)!
    expect(nodes(view.root).find(node => node.tag === 'input')?.props.modelValue).toBe('notes.txt')
    expect(nodes(view.root).find(node => node.props['aria-pressed'])?.props.label).toBe('share_expiry_never')
    expect(nodes(view.root).some(node => node.tag === 'ul')).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
    click(find('create'))
    expect(confirm).toHaveBeenLastCalledWith({ type: 'confirm', name: 'notes.txt', expiryHours: 0 })
    click(find('cancel'))
    expect(confirm).toHaveBeenLastCalledWith()
  } finally {
    view.unmount()
  }
})
