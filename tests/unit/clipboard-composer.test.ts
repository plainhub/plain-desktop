import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import PClipboard from '@/views/clipboard/PClipboard.vue'
import ClipboardComposer from '@/views/clipboard/ClipboardComposer.vue'
import VTextField from '@/components/base/VTextField.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import { click, clientTemplate, content, fire, nodes, renderView } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({ send: vi.fn() }))
const sending = ref(false)
const clipText = ref('')
const clipTextError = ref(false)
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ quick: 'clipboard' }) }))
vi.mock('@/views/clipboard/clipboard', () => ({ useClipboardData: () => ({
  items: ref([]), listError: ref(''), total: ref(0), page: ref(1), limit: ref(50), loading: ref(false),
  clipboardSync: ref(true), canClear: ref(false), clipText, clipTextError, setClipLoading: sending,
  sendToPhone: state.send,
}) }))
vi.mock('@/views/clipboard/ClipboardHistory.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: { render: () => null } }))

clientTemplate(PClipboard, 'src/views/clipboard/PClipboard.vue')
clientTemplate(ClipboardComposer, 'src/views/clipboard/ClipboardComposer.vue')
clientTemplate(VTextField, 'src/components/base/VTextField.vue')
clientTemplate(VFilledButton, 'src/components/base/VFilledButton.vue')

const progress = { render: () => h('span', { class: 'progress-stub' }) }
function render() {
  return renderView(PClipboard, {}, {
    ClipboardComposer, VTextField, VFilledButton, VCircularProgress: progress, VPagination: () => null,
  })
}
const source = (file: string) => parse(readFileSync(new URL('../../' + file, import.meta.url), 'utf8')).descriptor
const classes = (node: { props: Record<string, any> }) => String(node.props.class ?? '').split(' ')

it('renders the send-to-phone prompt as a floating label of the default text field', () => {
  const view = render()
  try {
    const all = nodes(view.root)
    const field = all.find(node => classes(node).includes('v-text-field'))!
    expect(classes(field)).not.toContain('is-filled')
    const label = all.find(node => node.tag === 'label')!
    expect(label.props.class).toBe('field-label')
    expect(content(label)).toBe('send_to_phone_clipboard')
    const input = all.find(node => node.tag === 'input')!
    expect(input.props.placeholder).toBeFalsy()
  } finally { view.unmount() }
})

it('marks the field focused or filled so the label floats to the top-left', async () => {
  const view = render()
  try {
    const all = nodes(view.root)
    const field = all.find(node => classes(node).includes('v-text-field'))!
    const input = all.find(node => node.tag === 'input')!
    expect(classes(field)).not.toContain('focused')
    fire(input, 'onFocus', {})
    await nextTick()
    expect(classes(field)).toContain('focused')
    fire(input, 'onBlur', {})
    await nextTick()
    expect(classes(field)).not.toContain('focused')
    expect(classes(field)).not.toContain('filled')
    clipText.value = 'hello'
    await nextTick()
    expect(classes(field)).toContain('filled')

    const styles = source('src/components/base/VTextField.vue').styles[0]!.content
    expect(styles).toMatch(/&\.focused\s*\{[\s\S]*?\.field-label\s*\{[^{}]*\btop:\s*0;/)
    expect(styles).toMatch(/&\.filled \.field-label\s*\{[^{}]*\btop:\s*0;/)
  } finally {
    view.unmount()
    clipText.value = ''
  }
})

it('renders a single text action in the field and emits send from Enter or click', async () => {
  state.send.mockClear()
  const view = render()
  try {
    const all = nodes(view.root)
    const field = all.find(node => classes(node).includes('v-text-field'))!
    const buttons = nodes(field).filter(node => node.tag === 'button')
    expect(buttons.map(content)).toEqual(['send'])
    const send = buttons[0]!
    expect(classes(send)).toContain('v-filled-button')
    expect(send.parent?.props.class).toBe('trailing-icon')
    expect(nodes(send).some(node => node.tag.startsWith('i-'))).toBe(false)

    clipText.value = 'hello'
    await nextTick()
    fire(all.find(node => node.props.class === 'text-field-wrapper')!, 'onKeyup', { key: 'Enter' })
    expect(state.send).toHaveBeenCalledOnce()
    click(send)
    expect(state.send).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
    clipText.value = ''
  }
})

it('disables Send for empty input, whitespace and an active request', async () => {
  const view = render()
  try {
    const send = () => nodes(view.root).find(node => node.tag === 'button' && content(node).includes('send'))!
    expect(send().props.disabled).toBe(true)
    clipText.value = '  '
    await nextTick()
    expect(send().props.disabled).toBe(true)
    clipText.value = 'hello'
    await nextTick()
    expect(send().props.disabled).toBe(false)
    sending.value = true
    await nextTick()
    expect(send().props.disabled).toBe(true)
    expect(nodes(send()).some(node => String(node.props.class).includes('progress-stub'))).toBe(true)
  } finally {
    view.unmount()
    sending.value = false
    clipText.value = ''
  }
})

it('shows the required error under the field', async () => {
  const view = render()
  try {
    expect(nodes(view.root).some(node => node.props.class === 'error-text')).toBe(false)
    clipTextError.value = true
    await nextTick()
    const error = nodes(view.root).find(node => node.props.class === 'error-text')!
    expect(content(error)).toBe('valid.required')
  } finally {
    view.unmount()
    clipTextError.value = false
  }
})

it('keeps a 16px gap above the composer', () => {
  expect(source('src/views/clipboard/PClipboard.vue').styles[0]?.content).toMatch(/\.clip-composer\s*\{[^{}]*\bmargin:\s*16px 16px 8px;/)
})
