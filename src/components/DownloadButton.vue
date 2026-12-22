<template>
  <TransferDropdown mode="download" :nested="nested" :single-download="single" :loading="loading" :small="small"
    :destination="destination" :destination-title="destinationTitle" :editable="canChooseDirectory || showHttpsNotice" :folders="folders" :folder-titles="folderTitles"
    :edit-folder-label="canEditFolderLabel ? editFolderNote : undefined"
    :default-option="canEditFolderLabel || showHttpsNotice ? defaultOption : undefined"
    @select="selectFolder" @select-default="selectDefault" @open="loadFolders"
    @first="single ? $emit('download') : $emit('download-each')" @second="$emit('download-zip')" :choose-directory="editDirectory"
    @close="$emit('close')"
  >
    <template v-if="showHttpsNotice" #directory-action>
      <div class="https-notice">
        <i-material-symbols:info-outline-rounded />
        <div>
          {{ t('download_folder_requires_https') }}
          <template v-if="httpsUrl">
            <a :href="httpsUrl" rel="noreferrer">{{ t('switch_to_https') }}</a>
            <small>{{ t('http_security_certificate') }}</small>
          </template>
        </div>
      </div>
    </template>
    <template v-if="$slots.trigger" #trigger><slot name="trigger" /></template>
    <template v-if="$slots.panel" #panel><slot name="panel" /></template>
    <template v-if="$slots.actions" #actions="actions"><slot name="actions" v-bind="actions" /></template>
  </TransferDropdown>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { getApiBaseUrl } from '@/lib/api/api'
import { httpsPageUrl } from '@/lib/http-security'
import { useTempStore } from '@/stores/temp'
import { useI18n } from 'vue-i18n'
import TransferDropdown from '@/components/TransferDropdown.vue'
import { openModal } from '@/components/modal'
import PromptModal from '@/components/PromptModal.vue'
import {
  browserDirectories,
  browserDownloadUseDefault,
  canPickDownloadDirectory,
  formatBrowserDownloadDirectory,
  formatBrowserDownloadDirectoryTitle,
  pickBrowserDownloadDirectory,
  restoreDownloadDirectory,
  selectBrowserDefaultDirectory,
  selectBrowserDirectory,
  setBrowserDownloadDirectoryLabel,
} from '@/lib/browser-download-directory'
import { showActionError } from '@/hooks/show-action-error'
import { desktopDirectories, pickDesktopDirectory, readDesktopDirectories, selectDesktopDirectory } from '@/lib/desktop-download-directories'

withDefaults(defineProps<{
  nested?: boolean
  single?: boolean
  small?: boolean
  loading?: boolean
}>(), { single: true })

defineEmits<{
  close: []
  download: []
  'download-each': []
  'download-zip': []
}>()

const { t } = useI18n()
const canChooseDirectory = __IS_TAURI__ || canPickDownloadDirectory
const showHttpsNotice = !canChooseDirectory && window.location.protocol === 'http:'
const route = showHttpsNotice ? useRoute() : undefined
const httpsUrl = computed(() => route ? httpsPageUrl(new URL(getApiBaseUrl()).origin + route.fullPath, useTempStore().app.httpsPort) : '')
const canEditFolderLabel = !__IS_TAURI__ && canPickDownloadDirectory
const folders = computed(() => __IS_TAURI__ ? desktopDirectories.value : browserDirectories.value.map(formatBrowserDownloadDirectory))
const folderTitles = computed(() => __IS_TAURI__ ? desktopDirectories.value : browserDirectories.value.map(formatBrowserDownloadDirectoryTitle))
const usesBrowserDefault = computed(() => browserDownloadUseDefault.value || !folders.value.length)
const defaultOption = computed(() => ({ label: t('browser_default'), selected: usesBrowserDefault.value }))
const destination = computed(() => {
  if (!__IS_TAURI__ && usesBrowserDefault.value) return t('browser_default')
  return folders.value[0] ?? (__IS_TAURI__ ? '' : t('browser_default'))
})
const destinationTitle = computed(() => {
  if (!__IS_TAURI__ && usesBrowserDefault.value) return destination.value
  return folderTitles.value[0] ?? destination.value
})

async function loadFolders() {
  try {
    if (__IS_TAURI__) await readDesktopDirectories()
    else if (canPickDownloadDirectory) await restoreDownloadDirectory()
  } catch (error) { showActionError(error) }
}

async function selectFolder(index: number) {
  try {
    if (__IS_TAURI__) await selectDesktopDirectory(desktopDirectories.value[index])
    else await selectBrowserDirectory(browserDirectories.value[index])
  } catch (error) { showActionError(error) }
}

async function selectDefault() {
  if (!canPickDownloadDirectory) return
  try {
    await selectBrowserDefaultDirectory()
  } catch (error) { showActionError(error) }
}

async function editDirectory() {
  try {
    return __IS_TAURI__ ? await pickDesktopDirectory() : await pickBrowserDownloadDirectory()
  } catch (error) {
    showActionError(error)
    return false
  }
}

function editFolderNote(index: number) {
  const entry = browserDirectories.value[index]
  if (!entry) return
  void openModal(PromptModal, {
    title: t('edit_folder_note'),
    value: entry.label ?? '',
    placeholder: entry.handle.name,
    allowEmpty: true,
    do: (value: string) => {
      void setBrowserDownloadDirectoryLabel(index, value).catch(showActionError)
    },
  })
}
</script>

<style scoped>
.https-notice {
  display: flex;
  gap: 8px;
  padding: 8px 16px;
  border-radius: 8px;
  background: var(--md-sys-color-surface-container-high);
  font-size: 0.8125rem;
  line-height: 20px;
}
.https-notice svg { flex: none; width: 20px; height: 20px; color: var(--md-sys-color-primary); }
.https-notice a { display: block; color: var(--md-sys-color-primary); font-weight: 600; text-decoration: underline; text-underline-offset: 4px; }
.https-notice small { display: block; margin-top: 8px; font-size: 0.75rem; }
</style>
