import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import { click, clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'
import ChatInput from '@/views/chat/ChatInput.vue'
import { readFile } from '@tauri-apps/plugin-fs'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/lib/screen-capture/capture-shortcut', () => ({ getCaptureShortcutStatus: async () => null }))
vi.mock('@/lib/tauri-plugins', () => ({ open: async () => ['C:\\Photos\\Trip.jpg'] }))
vi.mock('@tauri-apps/plugin-fs', () => ({ readFile: vi.fn(async () => new Uint8Array([1])) }))
vi.mock('@/views/chat/components/CaptureShortcutModal.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/chat/components/ChatDraftAttachment.vue', () => ({ default: { render: () => null } }))
clientTemplate(ChatInput, 'src/views/chat/ChatInput.vue')

it('reads the full Windows path but stages only the image name in chat', async () => {
  vi.stubGlobal('__IS_TAURI__', true)
  const stage = vi.fn()
  const view = renderView(ChatInput, { modelValue: '', createLoading: false, onStageAttachments: stage }, {
    EmojiTextField: { setup(_, { slots }) { return () => h('section', slots.footer?.()) } },
    VIconButton: { render: () => h('button') },
    VDropdown: { render: () => null },
  })
  try {
    click(nodes(view.root).find(node => node.tag === 'button')!)
    await vi.dynamicImportSettled()
    expect(readFile).toHaveBeenCalledWith('C:\\Photos\\Trip.jpg')
    expect(stage.mock.calls[0][0][0].file.name).toBe('Trip.jpg')
  } finally { view.unmount(); vi.unstubAllGlobals() }
})
