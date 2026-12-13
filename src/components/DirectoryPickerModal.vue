<template>
  <v-modal width="min(800px, calc(100vw - 32px))" @close="cancel">
    <template #headline>
      {{ title || $t('select_folder') }}
    </template>

    <template #content>
      <div class="directory-picker">
        <p class="subtle">{{ description || $t('folder_picker_hint') }}</p>
        <slot name="device" />
        <DirectoryBrowser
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
      </div>
    </template>

    <template #actions>
      <v-text-button v-if="transfer" :disabled="!canSelect" @click="createFolder">{{ $t('create_folder') }}</v-text-button>
      <v-text-button value="cancel" @click="cancel">{{ $t('cancel') }}</v-text-button>
      <v-filled-button :disabled="!canSelect" value="ok" @click="chooseCurrent">
        {{ $t(transfer ? transfer.action === 'copy' ? 'copy_here' : 'move_here' : 'select_this_folder') }}
      </v-filled-button>
    </template>
  </v-modal>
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
import { Modal, pushModal } from '@/components/modal'
import DirectoryBrowser from '@/components/DirectoryBrowser.vue'
import { useDirectoryPicker, type DirectoryPickerVolume } from '@/hooks/directory-picker'
import { useRecentSelectedDirs } from '@/hooks/recent-selected-dirs'

const props = withDefaults(defineProps<{
  title?: string
  description?: string
  initialPath?: string
  volume?: DirectoryPickerVolume
  allowRoot?: boolean
  transfer?: { action: 'copy' | 'move'; directories: string[]; device?: string }
}>(), {
  title: '',
  description: '',
  initialPath: '',
  volume: undefined,
  allowRoot: true,
})

const emit = defineEmits<{
  (e: typeof Modal.EVENT_PROMPT, path: string | undefined): void
}>()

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
  emit(Modal.EVENT_PROMPT, path)
}
function cancel() { emit(Modal.EVENT_PROMPT, undefined) }
</script>

<style scoped>
.directory-picker {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

@media (min-width: 704px) {
  :global(.v-modal-body:has(> .directory-picker)) {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .directory-picker {
    flex: 1;
    min-height: 0;
  }

  .directory-picker > p {
    flex-shrink: 0;
  }
}
</style>
