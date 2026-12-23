import { expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import MessageChatInput from '@/views/messages/MessageChatInput.vue'
import MessageComposer from '@/components/MessageComposer.vue'
import EmojiTextField from '@/components/EmojiTextField.vue'
import VTextField from '@/components/base/VTextField.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import { click, clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

clientTemplate(MessageChatInput, 'src/views/messages/MessageChatInput.vue')
clientTemplate(MessageComposer, 'src/components/MessageComposer.vue')
clientTemplate(EmojiTextField, 'src/components/EmojiTextField.vue')
clientTemplate(VTextField, 'src/components/base/VTextField.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')

it('uses the shared composer for SMS and keeps attachments and send state synchronized', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const text = ref('')
  const pendingFiles = ref<File[]>([])
  const disabled = ref(false)
  const onSend = vi.fn()
  const onRemoveFile = vi.fn()
  const view = renderView({ setup: () => () => h(MessageChatInput, {
    modelValue: text.value,
    pendingFiles: pendingFiles.value,
    totalPendingSize: pendingFiles.value.reduce((size, file) => size + file.size, 0),
    hasLargeNonImageFile: false,
    warnSize: 300 * 1024,
    sendDisabled: disabled.value,
    captureDisabled: false,
    sims: [],
    selectedSimId: -1,
    onSend,
    onRemoveFile,
  }) }, {}, { EmojiTextField, VTextField, VIconButton, VCircularProgress: { render: () => null }, VDropdown: { render: () => null } })
  const all = () => nodes(view.root)
  const send = () => all().find(node => node.props.class?.split(' ').includes('toolbar-send'))!
  const enter = () => {
    const preventDefault = vi.fn()
    fire(all().find(node => node.tag === 'textarea')!, 'onKeydown', { key: 'Enter', preventDefault })
    return preventDefault
  }
  try {
    expect(all().find(node => node.props.class === 'message-composer')).toBeDefined()
    expect(send().props.disabled).toBe(true)
    expect(enter()).toHaveBeenCalledOnce()
    expect(onSend).not.toHaveBeenCalled()
    text.value = 'Hello'
    await flush()
    expect(send().props.disabled).toBe(false)
    enter()
    expect(onSend).toHaveBeenCalledTimes(1)
    text.value = ''
    pendingFiles.value = [new File(['data'], 'audio.mp3', { type: 'audio/mpeg' })]
    await flush()
    expect(send().props.disabled).toBe(false)
    expect(all().find(node => node.props.class === 'chat-attachment-preview')).toBeDefined()
    click(all().find(node => node.props.class?.includes('chat-preview-remove'))!)
    expect(onRemoveFile).toHaveBeenCalledExactlyOnceWith(0)
    disabled.value = true
    await flush()
    expect(send().props.disabled).toBe(true)
    enter()
    expect(onSend).toHaveBeenCalledTimes(1)
  } finally { view.unmount(); vi.unstubAllGlobals() }
})
