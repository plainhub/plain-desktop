import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import PClipboard from '@/views/clipboard/PClipboard.vue'
import ClipboardComposer from '@/views/clipboard/ClipboardComposer.vue'
import VTextField from '@/components/base/VTextField.vue'
import VIconButton from '@/components/base/VIconButton.vue'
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
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')

const progress = { render: () => h('span', { class: 'progress-stub' }) }
function render() {
  return renderView(PClipboard, {}, {
    ClipboardComposer, VTextField, VIconButton, VCircularProgress: progress, VPagination: () => null,
  })
}
const source = (file: string) => parse(readFileSync(new URL('../../' + file, import.meta.url), 'utf8')).descriptor
const classes = (node: { props: Record<string, any> }) => String(node.props.class ?? '').split(' ')

it('renders the send-to-phone prompt as a floating label of a filled text field', () => {
  const view = render()
  try {
    const all = nodes(view.root)
    const field = all.find(node => classes(node).includes('v-text-field'))!
    expect(classes(field)).toContain('is-filled')
    const label = all.find(node => node.tag === 'label')!
    expect(label.props.class).toBe('field-label')
    expect(content(label)).toBe('send_to_phone_clipboard')
    const input = all.find(node => node.tag === 'input')!
    expect(input.props.placeholder).toBeFalsy()
    expect(all.some(node => classes(node).includes('v-filled-button'))).toBe(false)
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

it('sends on Enter and from the send button, and has no paste button', () => {
  state.send.mockClear()
  const view = render()
  try {
    const all = nodes(view.root)
    fire(all.find(node => node.props.class === 'text-field-wrapper')!, 'onKeyup', { key: 'Enter' })
    expect(state.send).toHaveBeenCalledOnce()

    expect(all.some(node => node.props['aria-label'] === 'paste')).toBe(false)
    expect(all.some(node => node.tag === 'i-material-symbols:content-paste-rounded')).toBe(false)
    const buttons = all.filter(node => node.tag === 'button' && classes(node).includes('btn-icon') && node.props['aria-label'] !== undefined)
    expect(buttons.map(node => node.props['aria-label'])).toEqual(['send'])

    const send = buttons[0]!
    expect(classes(send)).toContain('composer-send')
    expect(nodes(send).some(node => node.tag === 'i-material-symbols:send-outline-rounded')).toBe(true)
    click(send)
    expect(state.send).toHaveBeenCalledTimes(2)
  } finally { view.unmount() }
})

it('keeps the send button a 32px circle and its icon square despite the flex basis of btn-icon', () => {
  const styles = source('src/views/clipboard/ClipboardComposer.vue').styles[0]!.content
  const send = styles.match(/\.composer-send\.btn-icon\s*\{([\s\S]*?)\n\}/)![1]!
  expect(styles).toMatch(/\.composer-field \.composer-send\.btn-icon\s*\{/)
  expect(send).toMatch(/background:\s*var\(--md-sys-color-primary\)/)
  expect(send).toMatch(/\bflex:\s*0 0 32px;/)
  expect(send).toMatch(/\bwidth:\s*32px;/)
  expect(send).toMatch(/\bheight:\s*32px;/)
  expect(send).toMatch(/:deep\(svg\)\s*\{[^{}]*\bwidth:\s*20px;[^{}]*\bheight:\s*20px;/)
  expect(styles).toMatch(/padding-inline-end:\s*48px;/)

  // Root cause guard: the shared icon button is a 32px flex item, the field makes it 40px tall.
  const form = readFileSync(new URL('../../src/styles/_form.scss', import.meta.url), 'utf8')
  expect(form).toMatch(/@mixin btn-icon-size\(\$size, \$icon-size\)\s*\{[^{}]*flex:\s*0 0 \$size;/)
})

it('keeps the primary background on hover, active and focus instead of the gray icon-button hover', () => {
  const styles = source('src/views/clipboard/ClipboardComposer.vue').styles[0]!.content
  const hover = styles.match(/&:hover:not\(:disabled\),\s*&:active:not\(:disabled\),\s*&:focus-visible\s*\{([^}]*)\}/)
  expect(hover).not.toBeNull()
  expect(hover![1]).toMatch(/background:\s*var\(--md-sys-color-primary\)/)
  expect(styles).not.toMatch(/surface-container|rgba\(0, 0, 0, 0\.08\)/)

  // The field's gray hover rule is :deep(.btn-icon):hover; ours must outrank it (3 classes vs 1 class + 1 pseudo + 1 attribute... checked by class count).
  const field = source('src/components/base/VTextField.vue').styles[0]!.content
  expect(field).toMatch(/:deep\(\.btn-icon\)\s*\{[\s\S]*?&:hover\s*\{[^{}]*background-color:/)
})

it('shows progress on the send button while sending', async () => {
  const view = render()
  try {
    const send = () => nodes(view.root).find(node => node.tag === 'button' && node.props['aria-label'] === 'send')!
    expect(send().props.disabled).toBe(false)
    sending.value = true
    await nextTick()
    expect(send().props.disabled).toBe(true)
    expect(nodes(send()).some(node => String(node.props.class).includes('progress-stub'))).toBe(true)
  } finally {
    view.unmount()
    sending.value = false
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
