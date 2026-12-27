<template>
  <div class="actions">
    <DownloadButton small @download="item.isDir ? downloadDir(item.path) : downloadFile(item.path)" />
    <TransferDropdown v-if="item.isDir && !inZip" mode="upload" :inert="!!deleting" small :destination="item.path" @first="uploadFiles(item.path)" @second="uploadDir(item.path)" />

    <v-icon-button :aria-label="$t('move_to_trash')" v-if="!inZip" v-tooltip="$t('move_to_trash')" class="sm" :loading="deleting === 'row'" :disabled="!!deleting" @click.stop="$emit('trashItem', item)">
      <i-material-symbols:delete-outline-rounded />
    </v-icon-button>

    <v-dropdown v-model="infoMenuVisible">
      <template #trigger>
        <v-icon-button :aria-label="$t('info')" v-tooltip="$t('info')" class="sm">
          <i-material-symbols:info-outline-rounded />
        </v-icon-button>
      </template>
      <section class="card card-info">
        <div class="key-value vertical">
          <div class="key">{{ $t('path') }}</div>
          <div class="value">
            {{ item.path }}
          </div>
        </div>
      </section>
    </v-dropdown>

    <v-dropdown v-if="!inZip" v-model="actionsMenuVisible">
      <template #trigger>
        <v-icon-button :aria-label="$t('actions')" v-tooltip="$t('actions')" :disabled="!!deleting" class="sm">
          <i-material-symbols:more-horiz />
        </v-icon-button>
      </template>
      <button type="button" class="dropdown-item" @click.stop="$emit('duplicateItem', item); actionsMenuVisible = false">
        {{ $t('duplicate') }}
      </button>
      <button type="button" class="dropdown-item" @click.stop="$emit('moveItem', item); actionsMenuVisible = false">
        {{ $t('move_to') }}
      </button>
      <button type="button" class="dropdown-item" @click.stop="$emit('copyItem', item); actionsMenuVisible = false">
        {{ $t('copy_to') }}
      </button>
      <button v-if="!item.isDir && isTauri" type="button" class="dropdown-item" @click.stop="saveAs(item); actionsMenuVisible = false">
        {{ $t('save_as') }}
      </button>
      <v-copy-button
        v-if="!item.isDir" class="dropdown-item" :label="$t('copy_link')"
        :text="() => getFileUrlByPath(useTempStore().urlTokenKey, item.path)" @finish="actionsMenuVisible = false"
      />
      <button type="button" class="dropdown-item" @click.stop="$emit('shareLink', item); actionsMenuVisible = false">
        {{ $t('share_link') }}
      </button>
      <button v-if="item.isDir" type="button" class="dropdown-item" @click.stop="addToFavorites(item); actionsMenuVisible = false">
        {{ $t('add_to_favorites') }}
      </button>
      <button type="button" class="dropdown-item" @click.stop="renameItem(item); actionsMenuVisible = false">
        {{ $t('rename') }}
      </button>
    </v-dropdown>
  </div>
</template>

<script setup lang="ts">
import TransferDropdown from '@/components/TransferDropdown.vue'
import { ref } from 'vue'
import { getFileUrlByPath } from '@/lib/api/file'
import { useTempStore } from '@/stores/temp'
import type { IFile } from '@/lib/file'

interface Props {
  item: IFile
  inZip?: boolean
  deleting?: 'row' | 'bulk'
}

defineProps<Props>()

const isTauri = __IS_TAURI__

const emit = defineEmits<{
  downloadDir: [path: string]
  downloadFile: [path: string]
  saveAs: [item: IFile]
  uploadFiles: [path: string]
  uploadDir: [path: string]
  trashItem: [item: IFile]
  duplicateItem: [item: IFile]
  moveItem: [item: IFile]
  copyItem: [item: IFile]
  shareLink: [item: IFile]
  renameItem: [item: IFile]
  addToFavorites: [item: IFile]
}>()

const infoMenuVisible = ref(false)
const actionsMenuVisible = ref(false)

function downloadDir(path: string) {
  emit('downloadDir', path)
}

function downloadFile(path: string) {
  emit('downloadFile', path)
}

function saveAs(item: IFile) {
  emit('saveAs', item)
}

function uploadFiles(path: string) {
  emit('uploadFiles', path)
}

function uploadDir(path: string) {
  emit('uploadDir', path)
}

function renameItem(item: IFile) {
  emit('renameItem', item)
}

function addToFavorites(item: IFile) {
  emit('addToFavorites', item)
}
</script>

<style scoped lang="scss">
.actions {
  display: flex;
  gap: 4px;
  align-items: center;

  &.mobile {
    flex-wrap: wrap;
  }
}
</style>
