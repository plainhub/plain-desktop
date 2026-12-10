<template>
  <v-modal width="min(800px, calc(100vw - 32px))" @close="cancel">
    <template #headline>
      {{ title || $t('select_folder') }}
    </template>

    <template #content>
      <div class="directory-picker">
        <p class="subtle">{{ description || $t('folder_picker_hint') }}</p>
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
      <v-text-button value="cancel" @click="cancel">{{ $t('cancel') }}</v-text-button>
      <v-filled-button :disabled="!canSelect" value="ok" @click="chooseCurrent">
        {{ $t('select_this_folder') }}
      </v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { directoryPathKey } from '@/lib/file-path'
import { Modal } from '@/components/modal'
import DirectoryBrowser from '@/components/DirectoryBrowser.vue'
import { useDirectoryPicker, type DirectoryPickerVolume } from '@/hooks/directory-picker'
import { useRecentSelectedDirs } from '@/hooks/recent-selected-dirs'

const props = withDefaults(defineProps<{
  title?: string
  description?: string
  initialPath?: string
  volume?: DirectoryPickerVolume
  allowRoot?: boolean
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

const { volumes, loadingVolumes, rootPath, currentDir, listing, listingError, dirItems, selectRoot, selectDirectory, enterDir, dirName, reload } = useDirectoryPicker(props.initialPath, props.volume)

const { recentDirs, remember } = useRecentSelectedDirs()

const canSelect = computed(() => {
  if (loadingVolumes.value || listing.value || listingError.value || !rootPath.value) return false
  if (props.allowRoot) return true
  const path = directoryPathKey(currentDir.value)
  return path !== directoryPathKey(rootPath.value) && !volumes.value.some(volume => directoryPathKey(volume.mountPoint) === path)
})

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
