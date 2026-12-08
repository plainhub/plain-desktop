<template>
  <Teleport v-if="isActive && local" to="#header-start-slot" defer>
    <h2 class="local-logs-title">{{ $t('developer.logs') }}</h2>
  </Teleport>
  <Teleport v-if="isActive" to="#header-end-slot" defer>
    <v-outlined-button v-if="local" :disabled="sharing" :loading="sharing" @click="shareLogs">
      <i-material-symbols:upload-rounded />{{ $t('basic_settings.share_logs') }}…
    </v-outlined-button>
    <v-text-button v-if="local" class="clear-local-logs" :loading="clearing" @click="askClearLogs">
      <i-lucide:trash-2 />{{ $t('developer.clear_logs') }}
    </v-text-button>
    <DownloadButton v-if="!local && canManageLogs && logPath" @download="downloadLogs" />
    <v-icon-button v-if="!local && canManageLogs && lines.length > 0" v-tooltip="$t('developer.clear_logs')" :loading="clearing" @click="clearLogs">
      <i-lucide:trash-2 />
    </v-icon-button>
    <v-dropdown v-if="canManageLogs && logPath" v-model="pathOpen">
      <template #trigger>
        <v-icon-button>
          <i-lucide:info />
        </v-icon-button>
      </template>
      <section class="card card-info">
        <div class="key-value vertical">
          <div class="key">{{ $t('path') }}</div>
          <div class="value">{{ logPath }}</div>
        </div>
      </section>
    </v-dropdown>
    <v-icon-button v-tooltip="$t('refresh')" :loading="loading" @click="reload">
      <i-material-symbols:refresh-rounded />
    </v-icon-button>
  </Teleport>
  <div class="log-viewer-wrap">
    <div v-if="loading && lines.length === 0" class="state-wrap">
      <v-circular-progress indeterminate />
    </div>
    <template v-else-if="lines.length > 0">
      <div ref="editorContainer" class="log-editor" />
      <div v-if="loadingMore" class="loading-more-bar">
        <v-circular-progress indeterminate class="sm" />
      </div>
    </template>
    <div v-else class="state-wrap">
      <i-lucide:scroll-text class="state-icon" />
      <span class="state-text">{{ $t('no_data') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { showActionError } from '@/hooks/show-action-error'
import { useI18n } from 'vue-i18n'
import ConfirmModal from '@/components/ConfirmModal.vue'
import { pushModal } from '@/components/modal'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { invoke } from '@/lib/api/native-invoke'
import { GqlError } from '@/lib/api/gql-error'
import { computed, ref, onMounted, onUnmounted, onActivated, onDeactivated, shallowRef, nextTick } from 'vue'
import { EditorView, lineNumbers } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language'
import { oneDark } from '@codemirror/theme-one-dark'
import emitter from '@/plugins/eventbus'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { useDownload } from '@/hooks/files'
import { isLocalMode } from '@/lib/device/local-mode'
import { initQuery, initLazyQuery, appLogsGQL, appLogPathGQL } from '@/lib/api/query'
import { initMutation, clearAppLogsGQL } from '@/lib/api/mutation'

const PAGE_SIZE = 200
const { t } = useI18n()
const sharing = ref(false)
let activation = 0

const isActive = ref(false)
onActivated(() => { isActive.value = true; activation++ })
onDeactivated(() => { isActive.value = false; activation++ })

const lines = ref<string[]>([])
const offset = ref(0)
const hasMore = ref(true)
const loading = ref(false)
const loadingMore = ref(false)
const clearing = ref(false)
const editorContainer = ref<HTMLElement>()
const view = shallowRef<EditorView>()

const { app, urlTokenKey } = storeToRefs(useTempStore())
const local = computed(() => {
  void isActive.value
  return isLocalMode()
})
const canManageLogs = computed(() => local.value || app.value?.developerMode === true)
const { downloadFile } = useDownload(urlTokenKey)
const logPath = ref('')
const pathOpen = ref(false)

initQuery({
  handle(data: { appLogPath: string }, error: string) {
    if (!error && data?.appLogPath) logPath.value = data.appLogPath
  },
  document: appLogPathGQL,
  enabled: () => canManageLogs.value,
})

let isDark = document.documentElement.classList.contains('dark')

const baseTheme = EditorView.theme({
  '&': { height: '100%', fontSize: '0.8125rem' },
  '.cm-scroller': { overflow: 'auto', fontFamily: "'SF Mono', 'Fira Code', 'Fira Mono', Menlo, Consolas, monospace" },
  '.cm-content': { padding: '8px 0' },
  '.cm-line': { padding: '0 12px' },
  '.cm-gutters': { backgroundColor: 'transparent', borderRight: 'none' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
})

const lightTheme = EditorView.theme({
  '.cm-activeLine': { backgroundColor: 'transparent' },
})

function buildExtensions() {
  return [
    lineNumbers(),
    syntaxHighlighting(defaultHighlightStyle),
    EditorView.lineWrapping,
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    baseTheme,
    isDark ? oneDark : lightTheme,
  ]
}

function onScroll() {
  const scroller = view.value?.scrollDOM
  if (!scroller || loadingMore.value || !hasMore.value) return
  if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 300) {
    loadingMore.value = true
    fetchLogs()
  }
}

function setupScrollListener() {
  view.value?.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
}

function teardownScrollListener() {
  view.value?.scrollDOM.removeEventListener('scroll', onScroll)
}

function createEditor(content: string) {
  if (!editorContainer.value) return
  teardownScrollListener()
  view.value?.destroy()
  view.value = new EditorView({
    state: EditorState.create({ doc: content, extensions: buildExtensions() }),
    parent: editorContainer.value,
  })
  setupScrollListener()
}

function appendToEditor(newContent: string) {
  const v = view.value
  if (!v) return
  v.dispatch({ changes: { from: v.state.doc.length, to: v.state.doc.length, insert: '\n' + newContent } })
}

const { fetch: fetchLogs } = initLazyQuery({
  handle(data: { appLogs: string[] }, error: string) {
    loading.value = false
    loadingMore.value = false
    if (error) return
    const incoming = data?.appLogs ?? []
    hasMore.value = incoming.length === PAGE_SIZE
    if (offset.value === 0) {
      lines.value = incoming
      nextTick(() => createEditor(incoming.join('\n')))
    } else {
      lines.value = lines.value.concat(incoming)
      appendToEditor(incoming.join('\n'))
    }
    offset.value += incoming.length
  },
  document: appLogsGQL,
  variables: () => ({ offset: offset.value, limit: PAGE_SIZE }),
})

function reload() {
  offset.value = 0
  lines.value = []
  hasMore.value = true
  loading.value = true
  fetchLogs()
}

const { mutate: clearMutate } = initMutation({ document: clearAppLogsGQL }, showActionError)

async function clearLogs() {
  if (clearing.value) return
  const current = activation
  clearing.value = true
  try {
    const result = await clearMutate()
    if ((!local.value || result?.data?.clearAppLogs) && current === activation && isActive.value) reload()
  } finally { clearing.value = false }
}

function askClearLogs() {
  const current = activation
  return pushModal(ConfirmModal, {
    title: t('developer.clear_logs'),
    message: t('basic_settings.confirm_clear_logs'),
    confirmLabel: t('developer.clear_logs'),
    onConfirm: () => {
      if (current === activation && isActive.value && isLocalMode()) void clearLogs()
    },
  })
}

async function shareLogs() {
  if (sharing.value || !isActive.value || !isLocalMode()) return
  const current = activation
  sharing.value = true
  try {
    const result = await bindGraphqlClient()<{ exportAppLogs: string | null }>('mutation { exportAppLogs }', undefined, 120_000)
    if (current !== activation || !isLocalMode()) return
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    const path = result.data?.exportAppLogs
    if (!path) { emitter.emit('toast', t('basic_settings.no_logs')); return }
    await invoke('save_file_as', { path, name: 'PlainApp-logs.zip' })
  } catch (error) {
    if (current === activation) showActionError(error)
  } finally { sharing.value = false }
}

function downloadLogs() {
  if (logPath.value) {
    downloadFile(logPath.value, 'app.log')
  }
}

function colorModeChangedHandler() {
  isDark = document.documentElement.classList.contains('dark')
  if (view.value && lines.value.length > 0) {
    const doc = view.value.state.doc.toString()
    teardownScrollListener()
    view.value.destroy()
    view.value = new EditorView({
      state: EditorState.create({ doc, extensions: buildExtensions() }),
      parent: editorContainer.value!,
    })
    setupScrollListener()
  }
}

onMounted(() => {
  emitter.on('color_mode_changed', colorModeChangedHandler)
  reload()
})

onUnmounted(() => {
  teardownScrollListener()
  view.value?.destroy()
  emitter.off('color_mode_changed', colorModeChangedHandler)
})
</script>

<style lang="scss" scoped>
.local-logs-title { margin: 0; font-size: 1rem; white-space: nowrap; }
.clear-local-logs { color: var(--md-sys-color-error); }
.log-viewer-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.log-editor {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.log-editor :deep(.cm-editor) {
  height: 100%;
}

.loading-more-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
}

.state-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  flex: 1;
  color: var(--md-sys-color-on-surface-variant);

  .state-icon {
    width: 40px;
    height: 40px;
    opacity: 0.5;
  }

  .state-text {
    font-size: 0.875rem;
  }
}
</style>
