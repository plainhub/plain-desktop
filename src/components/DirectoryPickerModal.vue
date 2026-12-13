<template>
  <v-modal width="min(800px, calc(100vw - 32px))" @close="cancel">
    <template #headline>
      {{ title || $t('select_folder') }}
    </template>

    <template #content>
      <div class="directory-picker">
        <slot name="summary">
          <p class="subtle">{{ description || $t('folder_picker_hint') }}</p>
        </slot>
        <DirectoryPickerPanel
          :key="transfer?.device"
          ref="picker"
          :initial-path="initialPath"
          :volume="volume"
          :allow-root="allowRoot"
          :transfer="transfer"
          @choose="emit(Modal.EVENT_PROMPT, $event)"
        />
      </div>
    </template>

    <template #actions>
      <v-text-button v-if="transfer" class="create-folder" :disabled="!picker?.canSelect" @click="picker?.createFolder()">
        <i-material-symbols:create-new-folder-outline-rounded width="20" height="20" />
        {{ $t('create_folder') }}
      </v-text-button>
      <v-text-button value="cancel" @click="cancel">{{ $t('cancel') }}</v-text-button>
      <v-filled-button :disabled="!picker?.canSelect" value="ok" @click="picker?.chooseCurrent()">
        {{ $t(transfer ? transfer.action === 'copy' ? 'copy_here' : 'move_here' : 'select_this_folder') }}
      </v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { Modal } from '@/components/modal'
import DirectoryPickerPanel, { type DirectoryTransfer } from './DirectoryPickerPanel.vue'
import type { DirectoryPickerVolume } from '@/hooks/directory-picker'

withDefaults(defineProps<{
  title?: string
  description?: string
  initialPath?: string
  volume?: DirectoryPickerVolume
  allowRoot?: boolean
  transfer?: DirectoryTransfer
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

const picker = useTemplateRef('picker')
function cancel() { emit(Modal.EVENT_PROMPT, undefined) }
</script>

<style scoped>
.create-folder {
  margin-inline-end: auto;
}

.create-folder,
.create-folder ~ button {
  height: 40px;
}

.create-folder ~ .v-filled-button {
  border-radius: 999px;
  padding-inline: 24px;
}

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
