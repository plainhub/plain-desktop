<template>
  <TransferDropdown mode="download" :single-download="single" :loading="loading" :small="small"
    :destination="destination" :destination-title="destinationTitle" :editable="editable" :folders="folders" :folder-titles="folderTitles"
    :edit-folder-label="canEditFolderLabel ? editFolderNote : undefined"
    :default-option="canEditFolderLabel ? defaultOption : undefined"
    @select="selectFolder" @select-default="selectDefault" @open="loadFolders"
    @first="single ? $emit('download') : $emit('download-each')" @second="$emit('download-zip')" :choose-directory="editDirectory"
    @close="$emit('close')"
  >
    <template v-if="$slots.trigger" #trigger><slot name="trigger" /></template>
    <template v-if="$slots.panel" #panel><slot name="panel" /></template>
    <template v-if="$slots.actions" #actions="actions"><slot name="actions" v-bind="actions" /></template>
  </TransferDropdown>
</template>

<script setup lang="ts">
import { computed } from 'vue'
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
const editable = __IS_TAURI__ || canPickDownloadDirectory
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
