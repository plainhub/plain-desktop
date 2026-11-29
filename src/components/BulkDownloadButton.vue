<template>
  <v-icon-button v-if="single" v-tooltip="$t('download')" :loading="loading" @click.stop="$emit('download')">
    <i-material-symbols:download-rounded />
  </v-icon-button>
  <TransferDropdown v-else mode="download" :loading="loading"
    :destination="destination" :editable="editable" :folders="folders"
    @select="selectFolder" @open="loadFolders"
    @first="$emit('download-each')" @second="$emit('download-zip')" :choose-directory="editDirectory"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import TransferDropdown from '@/components/TransferDropdown.vue'
import { browserDirectories, selectBrowserDirectory, canPickDownloadDirectory, pickBrowserDownloadDirectory, restoreDownloadDirectory } from '@/lib/browser-download-directory'
import { showActionError } from '@/hooks/show-action-error'
import { desktopDirectories, pickDesktopDirectory, readDesktopDirectories, selectDesktopDirectory } from '@/lib/desktop-download-directories'

defineProps<{
  single: boolean
  loading?: boolean
}>()

defineEmits<{
  download: []
  'download-each': []
  'download-zip': []
}>()

const { t } = useI18n()
const editable = __IS_TAURI__ || canPickDownloadDirectory
const folders = computed(() => __IS_TAURI__ ? desktopDirectories.value : browserDirectories.value.map(folder => folder.name))
const destination = computed(() => folders.value[0] ?? (__IS_TAURI__ ? '' : t('browser_default')))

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

async function editDirectory() {
  try {
    return __IS_TAURI__ ? await pickDesktopDirectory() : await pickBrowserDownloadDirectory()
  } catch (error) {
    showActionError(error)
    return false
  }
}
</script>
