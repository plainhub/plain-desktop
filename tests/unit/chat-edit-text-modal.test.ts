import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import EditChatTextModal from '@/views/chat/components/EditChatTextModal.vue'
import { clientTemplate, click, content, fire, flush, ModalShell, nodes, renderView } from '../helpers/vue-node-renderer'

const { close } = vi.hoisted(() => ({ close: vi.fn() }))
vi.mock('@/components/modal', () => ({ closeById: close, getCurrentModal: () => ({ id: 1 }), modalQueue: { value: [{ id: 1 }] } }))
clientTemplate(EditChatTextModal, 'src/views/chat/components/EditChatTextModal.vue')

it('prefills the original text, keeps a failed edit open, and only submits changed nonblank text', async () => {
  close.mockClear()
  const onSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const view = renderView(EditChatTextModal, { text: 'Before', onSave }, {
    VModal: ModalShell,
    VTextField: { setup(_, { expose }) { expose({ focus: vi.fn() }); return () => h('textarea') } },
    VTextButton: { setup(_, { slots }) { return () => h('button', slots.default?.()) } },
    VFilledButton: { setup(_, { slots }) { return () => h('button', slots.default?.()) } },
  })
  const textarea = () => nodes(view.root).find(node => node.tag === 'textarea')!
  const button = (label: string) => nodes(view.root).find(node => node.tag === 'button' && content(node) === label)!
  try {
    expect(textarea().props.modelValue).toBe('Before')
    click(button('save'))
    fire(textarea(), 'onUpdate:modelValue', ' ')
    click(button('save'))
    expect(onSave).not.toHaveBeenCalled()
    fire(textarea(), 'onUpdate:modelValue', 'After\nSecond line')
    click(button('save'))
    await flush()
    expect(onSave).toHaveBeenCalledExactlyOnceWith('After\nSecond line')
    expect(close).not.toHaveBeenCalled()
    expect(textarea().props.modelValue).toBe('After\nSecond line')
    click(button('save'))
    await flush()
    expect(close).toHaveBeenCalledExactlyOnceWith(1)
    onSave.mockClear()
    close.mockClear()
    fire(textarea(), 'onUpdate:modelValue', 'Unsaved')
    click(button('cancel'))
    expect(close).toHaveBeenCalledExactlyOnceWith(1)
    expect(onSave).not.toHaveBeenCalled()
  } finally {
    view.unmount()
  }
})
