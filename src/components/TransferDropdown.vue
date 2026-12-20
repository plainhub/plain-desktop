<template>
  <v-dropdown ref="dropdown" v-model="visible" borderless>
    <template #trigger>
      <slot name="trigger">
        <v-icon-button v-tooltip="$t(mode)" :aria-label="$t(mode)" :class="{ sm: small }" :loading="loading">
          <i-material-symbols:upload-rounded v-if="mode === 'upload'" />
          <i-material-symbols:download-rounded v-else />
        </v-icon-button>
      </slot>
    </template>
    <slot v-if="$slots.panel" name="panel" />
    <div v-else class="transfer-menu" :class="{ 'fit-content': mode === 'download' && singleDownload && !editable }" @keydown.esc.stop="back">
      <template v-if="directoriesOpen">
        <button ref="backButton" class="dropdown-item" @click="back">
          <i-material-symbols:arrow-back-rounded />{{ $t('save_to') }}
        </button>
        <button v-if="defaultOption" class="dropdown-item" @click="selectDefault">
          <i-material-symbols:download-rounded />{{ defaultOption.label }}
          <i-material-symbols:check-rounded v-if="defaultOption.selected" class="trailing" />
        </button>
        <div v-for="(folder, index) in folders" :key="index" class="folder-row">
          <button class="dropdown-item" :title="folderTitles?.[index] ?? folder" @click="select(index)">
            <i-material-symbols:folder-outline-rounded />
            <span class="path"><bdi>{{ folder }}</bdi></span>
            <i-material-symbols:check-rounded v-if="index === 0 && !!destination && !defaultOption?.selected" class="trailing" />
          </button>
          <v-icon-button
            v-if="editFolderLabel"
            v-tooltip="$t('edit_folder_note')"
            :aria-label="$t('edit_folder_note')"
            class="sm edit-folder-btn"
            @click.stop="editFolder(index)"
          >
            <i-material-symbols:edit-rounded />
          </v-icon-button>
        </div>
        <slot name="directory-action">
          <button class="dropdown-item" @click="pickDirectory">
            <i-material-symbols:add-rounded />{{ $t('choose_another_folder') }}
          </button>
        </slot>
      </template>
      <template v-else>
        <button class="dropdown-item" @click="start('first')">
          {{ $t(mode === 'upload' ? 'upload_files' : singleDownload ? 'download' : 'download_individually') }}
        </button>
        <button v-if="!singleDownload" class="dropdown-item" @click="start('second')">
          {{ $t(mode === 'upload' ? 'upload_folder' : 'download_as_zip') }}
        </button>
        <component :is="editable ? 'button' : 'div'" v-if="destination !== undefined" ref="destinationRow" class="dropdown-item destination" :title="destinationTitle ?? destination" @click="openDestination">
          <span class="label">{{ $t('save_to') }}</span>
          <span class="path trailing"><bdi>{{ destination || $t('select_folder') }}</bdi></span>
          <i-material-symbols:chevron-right-rounded v-if="editable" />
        </component>
        <slot name="actions" :close="close" />
      </template>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import emitter from '@/plugins/eventbus'

const props = defineProps<{ mode: 'upload' | 'download'; singleDownload?: boolean; destination?: string; destinationTitle?: string; folders?: string[]; folderTitles?: string[]; editable?: boolean; loading?: boolean; small?: boolean; chooseDirectory?: () => Promise<boolean>; editFolderLabel?: (index: number) => void | Promise<void>; defaultOption?: { label: string; selected: boolean } }>()
const emit = defineEmits<{ first: []; second: []; select: [index: number]; 'select-default': []; open: []; close: [] }>()
const dropdown = ref<{ trigger: HTMLElement }>()
const visible = ref(false)
const directoriesOpen = ref(false)
const backButton = ref<HTMLButtonElement>()
const destinationRow = ref<HTMLElement>()

watch(visible, open => {
  directoriesOpen.value = false
  if (open) emit('open')
  else emit('close')
})

function start(action: 'first' | 'second') {
  emitter.emit('transfer_origin', dropdown.value!.trigger.getBoundingClientRect())
  close()
  if (action === 'first') emit('first')
  else emit('second')
}

function close() { visible.value = false }

function openDestination() {
  if (!props.editable) return
  directoriesOpen.value = true
  nextTick(() => backButton.value?.focus())
}

async function pickDirectory() {
  visible.value = false
  const chosen = await props.chooseDirectory?.()
  visible.value = true
  await nextTick()
  if (chosen) destinationRow.value?.focus()
  else openDestination()
}

function back() {
  if (!directoriesOpen.value) {
    visible.value = false
    return
  }
  directoriesOpen.value = false
  nextTick(() => destinationRow.value?.focus())
}

function select(index: number) {
  emit('select', index)
  back()
}

function selectDefault() {
  emit('select-default')
  back()
}

function editFolder(index: number) {
  visible.value = false
  void props.editFolderLabel?.(index)
}
</script>

<style scoped>
.transfer-menu {
  box-sizing: border-box;
  width: 304px;
  max-width: min(304px, calc(100vw - 32px));
  padding: 4px;
}
.transfer-menu.fit-content { width: max-content; }
.dropdown-item, .transfer-menu :deep(button.dropdown-item) {
  width: 100%;
  min-height: 40px;
  padding: 0 16px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: start;
}
.transfer-menu :deep(button.dropdown-item:hover) { background: var(--md-sys-color-surface-variant); }
.folder-row { display: flex; align-items: center; gap: 2px; }
.folder-row > .dropdown-item { flex: 1; min-width: 0; }
.edit-folder-btn { flex: none; }
.dropdown-item svg { width: 20px; height: 20px; flex: none; }
.destination { box-sizing: border-box; background: var(--md-sys-color-surface-container-high); }
div.destination { cursor: default; }
.label { color: var(--md-sys-color-on-surface-variant); }
.path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: start; }
.trailing { margin-left: auto; }
</style>
