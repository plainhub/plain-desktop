<template>
  <v-modal width="min(800px, calc(100vw - 32px))" @close="cancel">
    <template #headline>
      {{ title || $t('select_folder') }}
    </template>

    <template #content>
      <div class="picker">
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
      <v-filled-button :disabled="loadingVolumes || listing || !!listingError || !rootPath" value="ok" @click="chooseCurrent">
        {{ $t('select_this_folder') }}
      </v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { Modal } from '@/components/modal'
import DirectoryBrowser from '@/components/DirectoryBrowser.vue'
import { useDirectoryPicker, type DirectoryPickerVolume } from '@/hooks/directory-picker'
import { useRecentSelectedDirs } from '@/hooks/recent-selected-dirs'

const props = withDefaults(defineProps<{
  title?: string
  description?: string
  initialPath?: string
  volume?: DirectoryPickerVolume
}>(), {
  title: '',
  description: '',
  initialPath: '',
  volume: undefined,
})

const emit = defineEmits<{
  (e: typeof Modal.EVENT_PROMPT, path: string | undefined): void
}>()

const { volumes, loadingVolumes, rootPath, currentDir, listing, listingError, dirItems, selectRoot, selectDirectory, enterDir, dirName, reload } = useDirectoryPicker(props.initialPath, props.volume)

const { recentDirs, remember } = useRecentSelectedDirs()

function chooseCurrent() {
  const path = currentDir.value
  void remember(path)
  emit(Modal.EVENT_PROMPT, path)
}
function cancel() { emit(Modal.EVENT_PROMPT, undefined) }
</script>

<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
</style>
