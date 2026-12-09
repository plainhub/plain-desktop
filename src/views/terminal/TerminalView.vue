<template>
  <NoDataPlaceholder v-if="denied" :loading="false" :placeholder-key="AccessErrorCode.NoPermission" feature="ADB" />
  <section v-show="!denied" class="terminal">
    <span v-if="status" class="terminal-status help-text" role="status">{{ status }}</span>
    <div ref="surface" class="terminal-surface" :hidden="startFailed" :aria-label="$t('terminal.output')" dir="ltr" />
  </section>
</template>

<script setup lang="ts">
import { Terminal } from '@xterm/xterm'
import './xterm.css'
import { nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { useI18n } from 'vue-i18n'
import { stringToArrayBuffer } from '@/lib/strutil'
import emitter from '@/plugins/eventbus.js'
import { openInteractiveTerminal } from './terminal-api'

const { t } = useI18n()
const surface = ref<HTMLElement>()
const status = ref('')
const denied = ref(false)
const startFailed = ref(false)
let stopAccessUpdated: (() => void) | undefined
const encoder = new TextEncoder()
let terminal: Terminal | undefined
let session: ReturnType<typeof openInteractiveTerminal> | undefined
let observer: ResizeObserver | undefined

function measure(element: HTMLElement, instance: Terminal) {
  // Measure the rendered grid with its current number of rows and columns.
  const screen = instance.element?.querySelector('.xterm-screen')?.getBoundingClientRect()
  if (!screen?.width || !screen.height || !element.clientWidth || !element.clientHeight) return
  const viewport = instance.element?.querySelector<HTMLElement>('.xterm-viewport')
  const gutter = viewport ? viewport.offsetWidth - viewport.clientWidth : 0
  const cols = Math.max(2, Math.min(1000, Math.floor((element.clientWidth - gutter) * instance.cols / screen.width)))
  const rows = Math.max(1, Math.min(1000, Math.floor(element.clientHeight * instance.rows / screen.height)))
  return { cols, rows }
}

function terminalTheme(element: HTMLElement) {
  const { backgroundColor, color } = getComputedStyle(element)
  return {
    background: backgroundColor,
    foreground: color,
    cursor: color,
    cursorAccent: backgroundColor,
    selectionBackground: color,
    selectionForeground: backgroundColor,
  }
}

function updateTheme() {
  if (terminal && surface.value) terminal.options.theme = terminalTheme(surface.value)
}

function showStartFailure() {
  startFailed.value = true
  status.value = t('terminal.start_failed')
}

function connect() {
  const element = surface.value
  if (!element || terminal) return
  status.value = t('terminal.connecting')
  const instance = new Terminal({
    disableStdin: true,
    cursorBlink: true,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 14,
    theme: terminalTheme(element),
    linkHandler: { activate() {} },
  })
  terminal = instance
  instance.open(element)
  if (instance.textarea) {
    instance.textarea.setAttribute('aria-label', t('terminal.command'))
    instance.textarea.setAttribute('autocomplete', 'off')
  }
  const initial = measure(element, instance) ?? { cols: instance.cols, rows: instance.rows }
  let ready = false
  let ended = false
  let render = Promise.resolve()

  // xterm parses writes asynchronously. Apply each size only after pending bytes.
  function afterOutput(action: () => void | Promise<void>) {
    render = render.then(() => terminal === instance ? action() : undefined)
  }

  function drain() {
    return new Promise<void>(resolve => instance.write('', resolve))
  }

  const resize = () => {
    if (!ready || ended || terminal !== instance) return
    const dimensions = measure(element, instance)
    if (dimensions) session?.resize(dimensions)
  }
  observer = new ResizeObserver(resize)
  observer.observe(element)

  function send(bytes: Uint8Array) {
    if (instance.options.disableStdin) return
    status.value = session?.write(bytes) ? '' : t('terminal.input_full')
  }
  instance.onData(data => send(encoder.encode(data)))
  instance.onBinary(data => send(stringToArrayBuffer(data)))

  let active = false
  try {
    session = openInteractiveTerminal(
      initial,
      {
        opened({ cols, rows }) {
          active = true
          denied.value = false
          afterOutput(() => instance.resize(cols, rows))
        },
        resized({ cols, rows }) {
          afterOutput(async () => {
            await drain()
            if (terminal === instance) instance.resize(cols, rows)
          })
        },
        replayed() {
          afterOutput(async () => {
            await drain()
            if (ended || terminal !== instance) return
            status.value = ''
            await nextTick()
            if (ended || terminal !== instance) return
            ready = true
            resize()
            instance.options.disableStdin = false
            instance.focus()
          })
        },
        output(bytes) {
          afterOutput(() => instance.write(bytes))
        },
        ended(reason) {
          ended = true
          if (reason.type === 'denied') {
            denied.value = true
            dispose()
            return
          }
          instance.options.disableStdin = true
          if (!active && reason.type === 'disconnected') {
            showStartFailure()
            return
          }
          status.value = reason.type === 'exited'
            ? t('terminal.exit', { code: reason.code ?? '—' })
            : t('terminal.disconnected')
        },
      },
    )
  } catch {
    showStartFailure()
  }
}

function dispose() {
  observer?.disconnect()
  observer = undefined
  session?.close()
  session = undefined
  terminal?.dispose()
  terminal = undefined
  startFailed.value = false
  status.value = ''
}

function activate() {
  if (!stopAccessUpdated) emitter.on('color_mode_changed', updateTheme)
  stopAccessUpdated ??= graphqlSubscriptions.subscribe('accessUpdated', () => {
    if (denied.value) connect()
  })
  connect()
}

function deactivate() {
  emitter.off('color_mode_changed', updateTheme)
  stopAccessUpdated?.()
  stopAccessUpdated = undefined
  dispose()
}

onMounted(activate)
onActivated(activate)
onDeactivated(deactivate)
onBeforeUnmount(deactivate)
</script>

<style lang="scss" scoped>
.terminal {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 16px;
}
.terminal-surface {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background-color: var(--md-sys-color-surface);
  color: var(--md-sys-color-on-surface);
}
.terminal-status {
  overflow-wrap: anywhere;
}
</style>
