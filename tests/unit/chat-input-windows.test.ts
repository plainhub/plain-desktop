import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import { click, clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'
import ChatCaptureButton from '@/views/chat/components/ChatCaptureButton.vue'
import MessageComposer from '@/components/MessageComposer.vue'
import ChatInput from '@/views/chat/ChatInput.vue'
import { readFile } from '@/lib/tauri-plugins'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/screen-capture/capture-shortcut', () => ({ getCaptureShortcutStatus: async () => null }))
vi.mock('@/lib/tauri-plugins', () => ({ open: async () => ['C:\\Photos\\Trip.jpg'], readFile: vi.fn(async () => new Uint8Array([1])) }))
vi.mock('@/views/chat/components/CaptureShortcutModal.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/chat/components/ChatDraftAttachment.vue', () => ({ default: { render: () => null } }))
clientTemplate(ChatCaptureButton, 'src/views/chat/components/ChatCaptureButton.vue')
clientTemplate(MessageComposer, 'src/components/MessageComposer.vue')
clientTemplate(ChatInput, 'src/views/chat/ChatInput.vue')

it('reads the full Windows path but stages only the image name in chat', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  const stage = vi.fn()
  const capture = vi.fn()
  const view = renderView(ChatInput, { modelValue: '', createLoading: false, onStageAttachments: stage, onRequestCapture: capture }, {
    EmojiTextField: { setup(_, { slots }) { return () => h('section', slots.footer?.()) } },
    VIconButton: { render: () => h('button') },
    VDropdown: { render: () => null },
  })
  try {
    click(nodes(view.root).find(node => node.tag === 'button')!)
    await vi.dynamicImportSettled()
    click(nodes(view.root).find(node => node.props['data-testid'] === 'screen-capture-button')!)
    expect(capture).toHaveBeenCalledOnce()
    expect(readFile).toHaveBeenCalledWith('C:\\Photos\\Trip.jpg')
    expect(stage.mock.calls[0][0][0].file.name).toBe('Trip.jpg')
  } finally { view.unmount(); vi.unstubAllGlobals() }
})
