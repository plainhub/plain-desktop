<template>
  <PasteUpload v-if="uploadMenu?.dir && !filter.trash" :dir="uploadMenu.dir" :accept="uploadMenu.fileFilter" />
  <MediaToolbar
    page-title="page_title.videos"
    :selection="selection" :actions="actions" :download="download"
    :filter-trash="!!filter.trash" :limit="limit" :show-secondary="compact && !selection.checked"
  >
    <template #tag-action>
      <BulkTagDropdown :type="dataType" :tags="tags" :items="items" :selected-ids="selection.selectedIds" :real-all-checked="selection.realAllChecked" :q="q" />
    </template>
    <template #extra-actions>
      <v-icon-button :aria-label="$t('move_to_folder')" v-if="!filter.trash && hasMediaMove(app)" v-tooltip="$t('move_to_folder')" :loading="actions.moveLoading" @click.stop="actions.moveSelected">
        <i-material-symbols:drive-file-move-outline-rounded />
      </v-icon-button>
    </template>
    <template #actions>
      <MediaPageActions placement="top" :settings="settings" :filter-trash="!!filter.trash" :checked="selection.checked" :upload="uploadMenu" @sort="list.sort" />
    </template>
    <template #secondary>
      <MediaPageActions placement="secondary" :settings="settings" :filter-trash="!!filter.trash" :checked="selection.checked" @sort="list.sort" />
    </template>
  </MediaToolbar>

  <div ref="uploadScroller" class="scroll-content" @dragover.stop.prevent="upload.fileDragEnter">
    <div v-show="dropping" class="drag-mask" @drop.stop.prevent="upload.onDrop" @dragleave.stop.prevent="upload.fileDragLeave">{{ $t('release_to_send_files') }}</div>

    <template v-if="showGroups && groupedItems.length">
      <div v-for="(group, groupIndex) in groupedItems" :key="group.date" class="image-group">
        <div class="group-date-label">
          <span class="group-date-text" @click="toggleGroupByText(group)">{{ group.dateLabel }}</span>
          <v-checkbox
            :label="$t('select_all') + ': ' + group.dateLabel"
            v-if="selection.checked"
            touch-target="wrapper"
            :checked="groupCheckboxState(group).checked"
            :indeterminate="groupCheckboxState(group).indeterminate"
            @change="toggleGroup($event, group)"
          />
        </div>
        <div class="media-grid" :class="{ 'select-mode': selection.checked }">
          <template v-if="groupIndex === 0">
            <PageUploadItem v-for="task in pendingUploads" :key="task.id" :item="task" preview="video" kind="grid" />
          </template>
          <MediaGridItem v-for="{ item, idx } in group.entries" :key="item.id" :item="item" :index="idx" />
        </div>
      </div>
    </template>

    <div v-else-if="showGroups || !mainStore.videosCardView" class="media-grid" :class="{ 'select-mode': selection.checked }">
      <PageUploadItem v-for="task in pendingUploads" :key="task.id" :item="task" preview="video" kind="grid" />
      <MediaGridItem v-for="(item, idx) in items" :key="item.id" :item="item" :index="idx" :show-size="videoSortBy === 'SIZE_ASC' || videoSortBy === 'SIZE_DESC'" />
      <template v-if="loading && items.length === 0 && !pendingUploads.length"><section v-for="i in limit" :key="i" class="skeleton-image media-item"></section></template>
    </div>

    <div v-else class="main-list media-list" :class="{ 'select-mode': selection.checked }">
      <PageUploadItem v-for="task in pendingUploads" :key="task.id" :item="task" preview="video" kind="media" :compact="compact" />
      <MediaListItem v-for="(item, i) in items" :key="item.id" :item="item" :index="i" />
      <image-video-list-skeleton v-if="loading && items.length === 0 && !pendingUploads.length" :limit="limit" :is-phone="compact" />
    </div>

    <NoDataPlaceholder v-if="!loading && items.length === 0 && !pendingUploads.length" :loading="loading" :access="app.access" :device-type="app.deviceType" :placeholder-key="listError" feature="VIDEOS" />
    <v-pagination v-if="!scrollMode && selection.total > limit" :page="page" :go="gotoPage" :total="selection.total" :limit="limit" :page-size="limit" :on-change-page-size="onChangePageSize" />
    <div v-if="scrollMode" ref="sentinel" class="scroll-sentinel"></div>
    <input ref="fileInput" style="display: none" type="file" accept="video/*" multiple @change="upload.uploadChanged" />
    <input ref="dirFileInput" style="display: none" type="file" accept="video/*" multiple webkitdirectory mozdirectory directory @change="upload.dirUploadChanged" />
  </div>
</template>

<script setup lang="ts">
import PageUploadItem from '@/components/PageUploadItem.vue'
import { usePageUploads } from '@/hooks/page-uploads'
import PasteUpload from '@/components/PasteUpload'
import { provide, proxyRefs } from 'vue'
import { videosGQL } from '@/lib/api/query'
import type { IVideo } from '@/lib/interfaces'
import { DataType } from '@/lib/data'
import { getSortItems, getVideoGroupByItems } from '@/lib/file'
import { hasMediaMove } from '@/lib/feature'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import MediaPageActions from '@/components/media/MediaPageActions.vue'
import MediaGridItem from '@/components/media/MediaGridItem.vue'
import MediaToolbar from '@/components/media/MediaToolbar.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { useMediaPreviewRoute } from '@/hooks/media-preview-route'
import { useTempStore } from '@/stores/temp'
import { useMediaRoute } from '@/hooks/media-route'
import { useMediaList, withMediaFileIds } from '@/hooks/media-list'
import { useMediaUpdates } from '@/hooks/media-updates'
import { useMediaSelectionActions } from '@/hooks/media-selection'
import { useMediaDownload } from '@/hooks/media-download'
import { useMediaPageUpload } from '@/hooks/media-page-upload'
import { useDeleteMediaItem } from '@/hooks/media'
import { mediaActionsKey, mediaCatalogKey, mediaSelectionKey } from '@/hooks/media-item'
import { useMediaGroups } from '@/hooks/media-groups'
import { useCompactLayout } from '@/hooks/panel-layout'

const mainStore = useMainStore()
const { videoSortBy, videosScrollPaging, videosGroupBy, videosCardView } = storeToRefs(mainStore)
const { app, urlTokenKey } = storeToRefs(useTempStore())
const settings = {
  sortBy: videoSortBy, sortItems: getSortItems(), scrollPaging: videosScrollPaging,
  groupBy: videosGroupBy, groupByItems: getVideoGroupByItems(), cardView: videosCardView,
}

const route = useMediaRoute(DataType.VIDEO)
const { dataType, filter, page, q, limit, gotoPage, onChangePageSize } = route
const list = useMediaList(route, {
  document: videosGQL,
  read: (data: { videos: IVideo[]; videoCount?: number }) => ({
    items: withMediaFileIds(data.videos, urlTokenKey.value), total: data.videoCount,
  }),
}, settings)
useMediaUpdates(route, list)

const { items, loading, listError, scrollMode, sentinel, showGroups } = list
const { buckets, tags, bucketsMap, viewBucket } = list.catalog
const selection = proxyRefs(list.selection)
const actions = proxyRefs(useMediaSelectionActions(route, list.selection))
const download = useMediaDownload(route, items, list.selection)
const upload = useMediaPageUpload(dataType, filter, buckets)
const { fileInput, dirFileInput, dropping, uploadMenu } = upload
const pendingUploads = usePageUploads(items, () => !filter.trash)

const compact = useCompactLayout()
const { groupedItems, groupCheckboxState, toggleGroup, toggleGroupByText } = useMediaGroups(items, list.selection)
const view = useMediaPreviewRoute(dataType, items, loading, () => !!filter.trash, list.loadMore)

provide(mediaSelectionKey, { selection, view })
provide(mediaCatalogKey, { dataType, tags, bucketsMap, viewBucket: id => viewBucket(mainStore, id) })
provide(mediaActionsKey, { filter, actions, deleteItem: useDeleteMediaItem(), downloadMediaFile: download.downloadMediaFile })
</script>
