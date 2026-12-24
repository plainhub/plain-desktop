import { expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import MessageChatInput from '@/views/messages/MessageChatInput.vue'
import MessageDraftAttachment from '@/components/MessageDraftAttachment.vue'
import FileThumb from '@/components/files/FileThumb.vue'
import MessageComposer from '@/components/MessageComposer.vue'
import EmojiTextField from '@/components/EmojiTextField.vue'
import VTextField from '@/components/base/VTextField.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import { click, clientTemplate, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const openMedia = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open: openMedia }) }))
vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))

clientTemplate(MessageChatInput, 'src/views/messages/MessageChatInput.vue')
clientTemplate(MessageDraftAttachment, 'src/components/MessageDraftAttachment.vue')
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')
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
  }) }, {}, { EmojiTextField, VTextField, VIconButton, FileThumb, VCircularProgress: { render: () => null }, VDropdown: { render: () => null } })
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
    expect(all().find(node => node.props.class === 'staged-attachments')).toBeDefined()
    click(all().find(node => node.props.class?.includes('remove-attachment'))!)
    expect(onRemoveFile).toHaveBeenCalledExactlyOnceWith(0)
    disabled.value = true
    await flush()
    expect(send().props.disabled).toBe(true)
    enter()
    expect(onSend).toHaveBeenCalledTimes(1)
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('keeps the correct SMS preview after removing an identically named image', async () => {
  vi.stubGlobal('__IS_TAURI__', false)
  const first = new File(['first'], 'photo.png', { type: 'image/png' })
  const second = new File(['second'], 'photo.png', { type: 'image/png' })
  const pendingFiles = ref([first, second])
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const view = renderView({ setup: () => () => h(MessageChatInput, {
    modelValue: '', pendingFiles: pendingFiles.value, totalPendingSize: 0,
    hasLargeNonImageFile: false, warnSize: 300 * 1024, sendDisabled: false,
    captureDisabled: false, sims: [], selectedSimId: -1,
    onRemoveFile: index => { pendingFiles.value.splice(index, 1) },
  }) }, {}, { EmojiTextField, VTextField, VIconButton, FileThumb, VCircularProgress: { render: () => null }, VDropdown: { render: () => null } })
  const images = () => nodes(view.root).filter(node => node.tag === 'img' && node.props.src?.startsWith('blob:'))
  try {
    const [firstImage, secondImage] = images()
    expect(firstImage?.props.src).not.toBe(secondImage?.props.src)
    click(secondImage!.parent!)
    const identity = openMedia.mock.lastCall![1][0].previewIdentity
    click(nodes(view.root).find(node => node.props['aria-label'] === 'remove: photo.png')!)
    await flush()
    expect(images()).toEqual([secondImage])
    expect(revoke).toHaveBeenCalledExactlyOnceWith(firstImage!.props.src)
    click(secondImage!.parent!)
    expect(openMedia).toHaveBeenLastCalledWith(0, [expect.objectContaining({ src: secondImage!.props.src, imageOrigin: 'attachment', previewIdentity: identity })], true)
  } finally { view.unmount(); revoke.mockRestore(); vi.unstubAllGlobals() }
})
