import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import * as prefs from '@/lib/prefs/core'
import VCopyButton from '@/components/base/VCopyButton.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import ShareFields from '@/components/ShareFields.vue'
import ShareOptionsModal from '@/components/ShareOptionsModal.vue'
import { clientTemplate, click, content, fire, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'

const access = vi.hoisted(() => ({ write: vi.fn(), toast: vi.fn() }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => true }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => 'local', bindGraphqlClient: () => access.write }))
vi.mock('@/components/toaster', () => ({ default: access.toast }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/modal', () => ({ Modal: { EVENT_PROMPT: 'prompt' } }))
clientTemplate(VCopyButton, 'src/components/base/VCopyButton.vue')
clientTemplate(VFilledButton, 'src/components/base/VFilledButton.vue')
clientTemplate(ShareFields, 'src/components/ShareFields.vue')
clientTemplate(ShareOptionsModal, 'src/components/ShareOptionsModal.vue')

const components = {
  VModal: ModalShell, VCopyButton, VCircularProgress: () => null,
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

it('prepopulates the file name and Never, and animates the create button before closing', async () => {
  vi.useFakeTimers()
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const createLink = vi.fn().mockResolvedValue('https://device.test/s/test')
  const confirm = vi.fn()
  const view = renderView(ShareOptionsModal, { path: '/fixtures/notes.txt', createLink, onPrompt: confirm }, components)
  try {
    const find = (label: string) => nodes(view.root).find(node => node.tag === 'button' && content(node) === label)!
    expect(nodes(view.root).find(node => node.tag === 'input')?.props.modelValue).toBe('notes.txt')
    expect(nodes(view.root).find(node => node.props['aria-pressed'])?.props.label).toBe('share_expiry_never')
    expect(nodes(view.root).some(node => node.tag === 'ul')).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
    click(find('create'))
    await flush()
    expect(createLink).toHaveBeenCalledExactlyOnceWith({ type: 'confirm', name: 'notes.txt', expiryHours: 0 })
    expect(writeText).toHaveBeenCalledExactlyOnceWith('https://device.test/s/test')
    expect(nodes(view.root).some(node => node.props.class === 'success-pop')).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(800)
    expect(confirm).toHaveBeenLastCalledWith()
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('requires an explicit successful remote access change and keeps the share draft', async () => {
  prefs.applySnapshot({ remote_access: false })
  const createLink = vi.fn()
  const view = renderView(ShareOptionsModal, { path: '/fixtures/notes.txt', createLink }, components)
  const button = (label: string) => nodes(view.root).find(node => node.tag === 'button' && content(node) === label)
  const name = () => nodes(view.root).find(node => node.tag === 'input')!
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(content(view.root)).toContain('share_remote_access_required')
    expect(button('create')).toBeUndefined()
    expect(access.write).not.toHaveBeenCalled()
    fire(name(), 'onUpdate:modelValue', 'Lab notes')
    click(nodes(view.root).find(node => node.props.label === 'share_expiry_1d')!)
    access.write.mockRejectedValueOnce(new Error('denied'))
    click(button('enable_remote_access')!)
    await flush()
    expect(content(view.root)).toContain('denied')
    expect(button('create')).toBeUndefined()
    expect(access.toast).not.toHaveBeenCalled()
    let finish!: () => void
    access.write.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ data: { result: true } }) }))
    click(button('enable_remote_access')!)
    await flush()
    expect(button('create')).toBeUndefined()
    expect(access.write.mock.calls[1][1]).toEqual({ key: 'remote_access', value: true })
    finish()
    await flush()
    expect(button('create')).toBeDefined()
    expect(content(view.root)).not.toContain('share_remote_access_required')
    expect(name().props.modelValue).toBe('Lab notes')
    expect(nodes(view.root).find(node => node.props['aria-pressed'])?.props.label).toBe('share_expiry_1d')
    expect(createLink).not.toHaveBeenCalled()
    prefs.applySnapshot({ remote_access: false })
    await flush()
    expect(button('create')).toBeUndefined()
    expect(content(view.root)).not.toContain('denied')
  } finally {
    error.mockRestore()
    view.unmount()
    prefs.applySnapshot({})
  }
})
