<template>
  <DirectoryBrowser
    :transfer="!!transfer"
    :volumes="volumes"
    :volume="volume"
    :loading-volumes="loadingVolumes"
    :active-root="rootPath"
    :current-dir="currentDir"
    :listing="listing"
    :listing-error="listingError"
    :dir-items="dirItems"
    :dir-name="dirName"
    :recent-dirs="recentDirs"
    @select-root="selectRoot"
    @enter-dir="enterDir"
    @select-recent="selectDirectory"
    @reload="reload"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { useI18n } from 'vue-i18n'
import { createDirGQL, initMutation } from '@/lib/api/mutation'
import { showActionError } from '@/hooks/show-action-error'
import EditValueModal from '@/components/EditValueModal.vue'
import { fileNameError } from '@/lib/file'
import { directoryWithinRoot, joinPath, directoryPathKey } from '@/lib/file-path'
import { pushModal } from '@/components/modal'
import DirectoryBrowser from '@/components/DirectoryBrowser.vue'
import { useDirectoryPicker, type DirectoryPickerVolume } from '@/hooks/directory-picker'
import { useRecentSelectedDirs } from '@/hooks/recent-selected-dirs'

export type DirectoryTransfer = { action: 'copy' | 'move'; directories: string[]; device?: string }

const props = defineProps<{
  initialPath: string
  volume?: DirectoryPickerVolume
  allowRoot: boolean
  transfer?: DirectoryTransfer
}>()
const emit = defineEmits<{ choose: [path: string] }>()

const device = props.transfer?.device
const request = device === undefined ? undefined : bindGraphqlClient(false, device)
const { volumes, loadingVolumes, rootPath, currentDir, listing, listingError, dirItems, selectRoot, selectDirectory, enterDir, dirName, reload } = useDirectoryPicker(props.initialPath, props.volume, device, request)

const { recentDirs, remember } = useRecentSelectedDirs(true, request)

const canSelect = computed(() => {
  if (loadingVolumes.value || listing.value || listingError.value || !rootPath.value) return false
  if (props.transfer?.directories.some(dir => directoryWithinRoot(currentDir.value, dir))) return false
  if (props.allowRoot) return true
  const path = directoryPathKey(currentDir.value)
  return path !== directoryPathKey(rootPath.value) && !volumes.value.some(volume => directoryPathKey(volume.mountPoint) === path)
})

const { t } = useI18n()
function createFolder() {
  const parent = currentDir.value
  pushModal(EditValueModal, {
    title: t('create_folder'), placeholder: t('name'), borderless: true,
    validate: fileNameError,
    mutation: () => initMutation({ document: createDirGQL, request }, showActionError),
    getVariables: (value: string) => ({ path: joinPath(parent, value) }),
    done: (value: string) => enterDir(joinPath(parent, value)),
  })
}

function chooseCurrent() {
  if (!canSelect.value) return
  const path = currentDir.value
  void remember(path)
  emit('choose', path)
}

defineExpose({ canSelect, createFolder, chooseCurrent })
</script>
