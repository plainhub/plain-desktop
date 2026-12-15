<template>
  <div class="actions" :class="{ 'is-confirming': confirming }">
    <template v-if="filter.trash">
      <v-icon-button :id="deleteAnchor" v-tooltip="$t('delete')" class="sm" @click.stop="confirming = true">
          <i-material-symbols:delete-forever-outline-rounded />
      </v-icon-button>
      <v-icon-button v-tooltip="$t('restore')" class="sm" :loading="restoreLoading(`ids:${item.id}`)" @click.stop="restore(dataType, `ids:${item.id}`)">
          <i-material-symbols:restore-from-trash-outline-rounded />
      </v-icon-button>
      <DownloadButton small @download="downloadFile(item.path, getFileName(item.path).replace(' ', '-'))" />
    </template>
    <template v-else>
      <template v-if="!removeTrack">
        <v-icon-button
          v-tooltip="$t('move_to_trash')"
          class="sm"
          :loading="trashLoading(`ids:${item.id}`)"
          @click.stop="trash(dataType, `ids:${item.id}`)"
        >
          <i-material-symbols:delete-outline-rounded />
        </v-icon-button>
        <DownloadButton small @download="downloadFile(item.path, getFileName(item.path).replace(' ', '-'))" />
        <TagRelationsDropdown :type="dataType" :tags="tags" :item="{ key: item.id }" :selected="item.tags" />
      </template>
      <v-icon-button v-if="isInPlaylist(item) && !animatingIds.includes(item.id)" v-tooltip="$t('remove_from_playlist')" class="sm" @click.stop.prevent="handleRemoveFromPlaylist($event, item)">
        <i-material-symbols:playlist-remove class="playlist-remove-icon" />
      </v-icon-button>
      <v-icon-button v-else-if="isInPlaylist(item) && animatingIds.includes(item.id)" class="sm" :disabled="true">
        <i-material-symbols:playlist-remove class="playlist-remove-icon rotating" />
      </v-icon-button>
      <v-icon-button v-else-if="!isInPlaylist(item) && !animatingIds.includes(item.id)" v-tooltip="$t('add_to_playlist')" class="sm" @click.stop.prevent="addToPlaylist($event, item)">
        <i-material-symbols:playlist-add class="playlist-add-icon" />
      </v-icon-button>
      <v-icon-button v-else-if="!isInPlaylist(item) && animatingIds.includes(item.id)" class="sm" :disabled="true">
        <i-material-symbols:playlist-add class="playlist-add-icon rotating" />
      </v-icon-button>
      <v-icon-button v-if="removeTrack" v-tooltip="$t('audio_remove_track')" :aria-label="$t('audio_remove_track')" class="sm" :loading="removing" @click.stop="remove">
        <i-lucide:circle-minus />
      </v-icon-button>
      <DownloadButton v-if="removeTrack" small @download="downloadFile(item.path, getFileName(item.path).replace(' ', '-'))" @close="showTags = false">
        <template #trigger>
          <v-icon-button class="sm" :aria-label="$t('actions')" :loading="trashLoading(`ids:${item.id}`)"><i-material-symbols:more-horiz /></v-icon-button>
        </template>
        <template #actions="{ close }">
          <button class="dropdown-item" @click.stop="showTags = true">{{ $t('add_to_tags') }}</button>
          <button class="dropdown-item" @click.stop="close(); trash(dataType, `ids:${item.id}`)">{{ $t('move_to_trash') }}</button>
        </template>
        <template v-if="showTags" #panel>
          <TagRelationsPicker :type="dataType" :tags="tags" :item="{ key: item.id }" :selected="item.tags" />
        </template>
      </DownloadButton>
    </template>
    <v-circular-progress v-if="playLoading && item.path === playPath" indeterminate class="sm" />
    <v-icon-button v-else-if="isAudioPlaying(item)" v-tooltip="$t('pause')" class="sm" @click.stop="pause()">
      <i-material-symbols:pause-circle-outline-rounded />
    </v-icon-button>
    <delete-confirm-popup v-if="confirming" v-model="confirming" :anchor="deleteAnchor" :name="item.title" @confirm="onConfirmDelete" />
  </div>
</template>

<script setup lang="ts">
import { removePlaylistTrackKey } from './hooks/audio-library'
import { inject, ref, useId } from 'vue'
import type { IAudio, IFilter, ITag } from '@/lib/interfaces'
import { DataType } from '@/lib/data'
import { getFileName } from '@/lib/api/file'
import { useI18n } from 'vue-i18n'

const { t: $t } = useI18n()

interface Props {
  item: IAudio
  filter: IFilter
  dataType: DataType
  animatingIds: string[]
  playLoading: boolean
  playPath: string
  // Functions passed from parent
  deleteItem: (dataType: DataType, item: IAudio) => void
  restore: (dataType: DataType, query: string) => void
  downloadFile: (path: string, fileName: string) => void
  trash: (dataType: DataType, query: string) => void
  handleRemoveFromPlaylist: (event: MouseEvent, item: IAudio) => void
  addToPlaylist: (event: MouseEvent, item: IAudio) => void
  tags: ITag[]
  pause: () => void
  isAudioPlaying: (item: IAudio) => boolean
  isInPlaylist: (item: IAudio) => boolean
  restoreLoading: (query: string) => boolean
  trashLoading: (query: string) => boolean
}

const props = defineProps<Props>()

const removeTrack = inject(removePlaylistTrackKey, undefined)
const removing = ref(false)
const showTags = ref(false)
async function remove() {
  removing.value = true
  try { await removeTrack?.(props.item.id) }
  finally { removing.value = false }
}

const deleteAnchor = useId()
const confirming = ref(false)

function onConfirmDelete() {
  props.deleteItem(props.dataType, props.item)
  confirming.value = false
}
</script>