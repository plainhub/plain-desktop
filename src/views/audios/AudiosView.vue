<template>
  <PasteUpload v-if="uploadMenu?.dir && !filter.trash" :dir="uploadMenu.dir" :accept="uploadMenu.fileFilter" />
  <MediaToolbar
    page-title="page_title.audios"
    :selection="selection" :actions="actions" :download="download"
    :filter-trash="!!filter.trash" :limit="limit" :show-secondary="false"
  >
    <template #tag-action>
      <BulkTagDropdown :type="dataType" :tags="tags" :items="items" :selected-ids="selection.selectedIds" :real-all-checked="selection.realAllChecked" :q="q" />
    </template>
    <template #extra-actions>
      <AudioPlaylistRemoveButton :ids="selection.selectedIds" :all="selection.realAllChecked" />
      <v-icon-button v-if="!filter.trash" v-tooltip="$t('add_to_playlist')" @click.stop="addItemsToPlaylist($event, selection.selectedIds, selection.realAllChecked, q)">
        <i-material-symbols:playlist-add />
      </v-icon-button>
      <v-icon-button v-if="!filter.trash && hasMediaMove(app)" v-tooltip="$t('move_to_folder')" :loading="actions.moveLoading" @click.stop="actions.moveSelected">
        <i-material-symbols:drive-file-move-outline-rounded />
      </v-icon-button>
    </template>
    <template #actions>
      <MediaPageActions placement="top" :settings="settings" :filter-trash="!!filter.trash" :checked="selection.checked" :upload="uploadMenu" @sort="list.sort" />
    </template>
  </MediaToolbar>

  <div ref="uploadScroller" class="scroll-content" @dragover.stop.prevent="upload?.fileDragEnter($event)">
    <div v-if="upload && dropping" class="drag-mask" @drop.stop.prevent="upload.onDrop" @dragleave.stop.prevent="upload.fileDragLeave">{{ $t('release_to_send_files') }}</div>
    <LayoutPanel v-slot="{ compact }" as="div" :compact-width="640" class="main-list audio-list" :class="{ 'select-mode': selection.checked }">
      <PageUploadItem v-for="task in pendingUploads" :key="task.id" :item="task" kind="media" :compact="compact" />
      <AudioListItem
        v-for="(item, i) in items" :key="item.id" :item="item" :index="i" :is-phone="compact" :show-updated-at="showUpdatedAt">
        <template #actions>
          <AudioActionButtons
            :item="item"
            :animating="animatingIds.includes(item.id)" :queued="isInPlaylist(item)"
            :play-loading="playLoading && item.path === playPath" :playing="isAudioPlaying(item)" :pause="pause"
            @toggle-queue="toggleQueue($event, item)" />
        </template>
      </AudioListItem>
      <template v-if="loading && !loaded && items.length === 0 && !pendingUploads.length">
        <AudioSkeletonItem v-for="i in 20" :key="i" :index="i" :is-phone="compact" :show-updated-at="showUpdatedAt" />
      </template>
    </LayoutPanel>
    <NoDataPlaceholder v-if="(loaded || !loading) && items.length === 0 && !pendingUploads.length" :loading="loading && !loaded" :access="app.access" :device-type="app.deviceType" :placeholder-key="listError" feature="AUDIO" />
    <v-pagination v-if="!scrollMode && selection.total > limit" :page="page" :go="gotoPage" :total="selection.total" :limit="limit" :page-size="limit" :on-change-page-size="onChangePageSize" />
    <div v-if="scrollMode" ref="sentinel" class="scroll-sentinel"></div>
    <input v-if="upload" ref="fileInput" style="display: none" type="file" accept="audio/*" multiple @change="upload.uploadChanged" />
    <input v-if="upload" ref="dirFileInput" style="display: none" type="file" accept="audio/*" multiple webkitdirectory mozdirectory directory @change="upload.dirUploadChanged" />
  </div>
</template>

<script setup lang="ts">
import PageUploadItem from '@/components/PageUploadItem.vue'
import { usePageUploads } from '@/hooks/page-uploads'
import PasteUpload from '@/components/PasteUpload'
import { computed, provide, proxyRefs, ref } from 'vue'
import { audiosGQL } from '@/lib/api/query'
import { getFileName } from '@/lib/file-path'
import type { IAudio, IAudioWithFileId } from '@/lib/interfaces'
import { DataType } from '@/lib/data'
import { getSortItems } from '@/lib/file'
import { hasMediaMove } from '@/lib/feature'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import { useAddToPlaylist, useAudioPlayer } from './hooks/useAudiosHooks'
import { audioPlayback } from '@/hooks/audio-playlist-store'
import LayoutPanel from '@/components/LayoutPanel.vue'
import MediaPageActions from '@/components/media/MediaPageActions.vue'
import MediaToolbar from '@/components/media/MediaToolbar.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import AudioPlaylistRemoveButton from './AudioPlaylistRemoveButton.vue'
import AudioActionButtons from './AudioActionButtons.vue'
import AudioListItem from './AudioListItem.vue'
import AudioSkeletonItem from './AudioSkeletonItem.vue'
import { useTempStore } from '@/stores/temp'
import { useMediaRoute } from '@/hooks/media-route'
import { useMediaList, withMediaFileIds } from '@/hooks/media-list'
import { useMediaUpdates } from '@/hooks/media-updates'
import { useMediaSelectionActions } from '@/hooks/media-selection'
import { useMediaDownload } from '@/hooks/media-download'
import { useMediaPageUpload } from '@/hooks/media-page-upload'
import { mediaActionsKey, mediaCatalogKey, mediaSelectionKey } from '@/hooks/media-item'
import { useDeleteMediaItem } from '@/hooks/media'

const mainStore = useMainStore()
const { audioSortBy, audiosScrollPaging } = storeToRefs(mainStore)
const { app, urlTokenKey, audioPlaying } = storeToRefs(useTempStore())
const settings = {
  sortBy: audioSortBy, sortItems: getSortItems('title'), scrollPaging: audiosScrollPaging,
}

const props = defineProps<{ collectionQuery?: string }>()
const route = useMediaRoute(DataType.AUDIO, props.collectionQuery)
const { dataType, filter, page, q, limit, gotoPage, onChangePageSize } = route
const list = useMediaList(route, {
  document: audiosGQL,
  read: (data: { items: IAudio[]; total?: number }) => ({
    items: withMediaFileIds(data.items, urlTokenKey.value), total: data.total,
  }),
}, settings)
useMediaUpdates(route, list)

const { items, loading, listError, scrollMode, sentinel, loaded } = list
const { buckets, tags, bucketsMap, viewBucket } = list.catalog
const selection = proxyRefs(list.selection)
const actions = proxyRefs(useMediaSelectionActions(route, list.selection))
const download = useMediaDownload(route, items, list.selection)
const upload = props.collectionQuery ? undefined : useMediaPageUpload(dataType, filter, buckets)
const { fileInput, dirFileInput, dropping, uploadMenu } = upload ?? {}
const pendingUploads = usePageUploads(items, () => !!upload && !filter.trash)

const showUpdatedAt = computed(() => audioSortBy.value === 'UPDATED_AT_ASC' || audioSortBy.value === 'UPDATED_AT_DESC')
const animatingIds = ref<string[]>([])
const isAudioPlaying = (item: IAudioWithFileId) => audioPlaying.value && audioPlayback.value.mediaId === item.id
const { play, playPath, loading: playLoading, pause } = useAudioPlayer(() => !!filter.trash)
const { addItemsToPlaylist, addToPlaylist, removeFromPlaylist, isInPlaylist } = useAddToPlaylist(selection.clearSelection)

provide(mediaSelectionKey, { selection, view: index => play(items.value[index]!) })
provide(mediaCatalogKey, { dataType, tags, bucketsMap, viewBucket: id => viewBucket(mainStore, id) })
provide(mediaActionsKey, {
  filter, actions, deleteItem: useDeleteMediaItem(),
  downloadMediaFile: ({ path }) => download.downloadFile(path, getFileName(path).replace(' ', '-')),
})

function toggleQueue(event: MouseEvent, item: IAudioWithFileId) {
  const update = isInPlaylist(item) ? removeFromPlaylist : addToPlaylist
  animatingIds.value.push(item.id)
  setTimeout(() => {
    update(event, item)
    setTimeout(() => { animatingIds.value = animatingIds.value.filter(id => id !== item.id) }, 200)
  }, 150)
}
</script>
