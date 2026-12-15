import { createApp, h, nextTick, ref } from 'vue'
import VDropdown from '@/components/base/VDropdown.vue'
import messages from '@/locales/en-US/common'
import '@/styles/main.scss'

const open = ref(false)
const help = ref(true)
const result = ref('Running')
createApp({
  render: () => [
    h('output', { id: 'result' }, result.value),
    h(VDropdown, {
      modelValue: open.value,
      'onUpdate:modelValue': (value: boolean) => { open.value = value },
    }, {
      trigger: () => h('button', { id: 'trigger', type: 'button' }, 'Clipboard options'),
      default: () => help.value
        ? h('div', { style: 'max-inline-size: 240px; padding: 16px' }, [
          h('div', { id: 'explanation' }, messages.clipboard_help.on),
          h('div', messages.clipboard_help.off),
          h('div', 'x'.repeat(90)),
        ])
        : h('div', { class: 'dropdown-item' }, 'Clipboard settings'),
    }),
  ],
}).mount('#app')

try {
  const trigger = document.querySelector<HTMLButtonElement>('#trigger')!
  trigger.click()
  await nextTick()
  const portal = document.querySelector<HTMLElement>('.v-dropdown-portal')!
  const explanation = portal.querySelector('#explanation')!
  const text = document.createRange()
  text.selectNodeContents(explanation)
  if (text.getClientRects().length < 2 || portal.scrollWidth > portal.clientWidth) {
    throw new Error('Help text must wrap without horizontal overflow')
  }
  trigger.click()
  help.value = false
  await nextTick()
  trigger.click()
  await nextTick()
  const item = document.querySelector<HTMLElement>('.v-dropdown-portal .dropdown-item')!
  if (getComputedStyle(item).whiteSpace !== 'nowrap') throw new Error('Menu items must stay on one line')
  result.value = 'PASS: Dropdown wraps help text and preserves single-line menu items'
} catch (error) {
  result.value = `FAIL: ${String(error)}`
}
