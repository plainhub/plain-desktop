<template>
  <MediaToolbar
    page-title="page_title.images"
    :selection="selection" :actions="actions" :download="download"
    :filter-trash="!!filter.trash" :limit="limit" :show-secondary="compact && !selection.checked"
  >
    <template #tag-action>
      <BulkTagDropdown :type="dataType" :tags="tags" :items="items" :selected-ids="selection.selectedIds" :real-all-checked="selection.realAllChecked" :q="q" />
    </template>
    <template #extra-actions>
      <v-icon-button v-if="!filter.trash && hasMediaMove(app)" v-tooltip="$t('move_to_folder')" :loading="actions.moveLoading" @click.stop="actions.moveSelected">
        <i-material-symbols:drive-file-move-outline-rounded />
      </v-icon-button>
    </template>
    <template #actions>
      <ImageSearchButton />
      <MediaPageActions placement="top" :settings="settings" :filter-trash="!!filter.trash" :checked="selection.checked" :upload="uploadMenu" @sort="list.sort" />
    </template>
    <template #secondary>
      <MediaPageActions placement="secondary" :settings="settings" :filter-trash="!!filter.trash" :checked="selection.checked" @sort="list.sort" />
    </template>
  </MediaToolbar>

  <div class="scroll-content" @dragover.stop.prevent="upload.fileDragEnter">
    <div v-show="dropping" class="drag-mask" @drop.stop.prevent="upload.onDrop" @dragleave.stop.prevent="upload.fileDragLeave">{{ $t('release_to_send_files') }}</div>

    <template v-if="showGroups">
      <template v-if="loading && items.length === 0">
        <div class="media-grid"><section v-for="i in limit" :key="i" class="skeleton-image media-item"></section></div>
      </template>
      <div v-for="group in groupedItems" :key="group.date" class="image-group">
        <div class="group-date-label">
          <span class="group-date-text" @click="toggleGroupByText(group)">{{ group.dateLabel }}</span>
          <v-checkbox
            v-if="selection.checked"
            touch-target="wrapper"
            :checked="groupCheckboxState(group).checked"
            :indeterminate="groupCheckboxState(group).indeterminate"
            @change="toggleGroup($event, group)"
          />
        </div>
        <div class="media-grid" :class="{ 'select-mode': selection.checked }">
          <!-- eslint-disable vue/valid-v-memo -->
          <MediaGridItem
            v-for="{ item, idx } in group.entries" :key="item.id"
            v-memo="[selection.checked, selection.selectedIdSet.has(item.id), selection.shiftEffectingIdSet.has(item.id), selection.shiftEffectingIdSet.has(item.id) && selection.shouldSelect, item, idx, idx === firstGroupedIndex]"
            :item="item" :checked="selection.checked"
            :selected="selection.selectedIdSet.has(item.id)" :shift-selected="selection.shiftEffectingIdSet.has(item.id)" :should-select="selection.shouldSelect" :data-type="dataType"
            @item-click="selection.handleItemClick($event, item, idx, view)" @item-mouse-enter="selection.handleMouseOver($event, idx)"
            @toggle-select="selection.toggleSelect($event, item, idx)" @view="view(idx)">
            <template #thumbnail><MediaThumbnail class="image-thumb image" :priority="idx === firstGroupedIndex ? 'high' : undefined" :src="getFileUrl(item.fileId, '&size=SM&v=' + encodeURIComponent(item.updatedAt))" :thumb-hash="item.thumbHash" /></template>
            <template v-if="item.size > 0" #info-right>{{ formatFileSize(item.size) }}</template>
          </MediaGridItem>
          <!-- eslint-enable vue/valid-v-memo -->
        </div>
      </div>
    </template>

    <div v-else-if="!mainStore.imagesCardView" class="media-grid" :class="{ 'select-mode': selection.checked }">
      <MediaGridItem
        v-for="(item, i) in items" :key="item.id"
        v-memo="[selection.checked, selection.selectedIdSet.has(item.id), selection.shiftEffectingIdSet.has(item.id), selection.shiftEffectingIdSet.has(item.id) && selection.shouldSelect, item, i]"
        :item="item" :checked="selection.checked"
        :selected="selection.selectedIdSet.has(item.id)" :shift-selected="selection.shiftEffectingIdSet.has(item.id)" :should-select="selection.shouldSelect" :data-type="dataType"
        @item-click="selection.handleItemClick($event, item, i, view)" @item-mouse-enter="selection.handleMouseOver($event, i)"
        @toggle-select="selection.toggleSelect($event, item, i)" @view="view(i)">
        <template #thumbnail><MediaThumbnail class="image-thumb image" :priority="i === 0 ? 'high' : undefined" :src="getFileUrl(item.fileId, '&size=SM&v=' + encodeURIComponent(item.updatedAt))" :thumb-hash="item.thumbHash" /></template>
        <template v-if="item.size > 0" #info-right>{{ formatFileSize(item.size) }}</template>
      </MediaGridItem>
      <template v-if="loading && items.length === 0"><section v-for="i in limit" :key="i" class="skeleton-image media-item"></section></template>
    </div>

    <div v-else class="main-list media-list" :class="{ 'select-mode': selection.checked }">
      <ImageListItem
        v-for="(item, i) in items" :key="item.id" :item="item" :index="i" :is-phone="compact"
        :selected-ids="selection.selectedIds" :shift-effecting-ids="selection.shiftEffectingIds" :should-select="selection.shouldSelect"
        :buckets-map="bucketsMap" :filter="filter" :data-type="dataType" :tags="tags" :main-store="mainStore"
        :handle-item-click="selection.handleItemClick" :handle-mouse-over="selection.handleMouseOver" :toggle-select="selection.toggleSelect"
        :view-bucket="viewBucket" :delete-item="deleteItem" :restore="actions.restore" :download-media-file="download.downloadMediaFile"
        :trash="actions.trash" :view="view"
        :restore-loading="actions.restoreLoading" :trash-loading="actions.trashLoading" />
      <image-video-list-skeleton v-if="loading && items.length === 0" :limit="limit" :is-phone="compact" />
    </div>

    <NoDataPlaceholder v-if="!loading && items.length === 0" :loading="loading" :access="app.access" :placeholder-key="listError" feature="IMAGES" />
    <v-pagination v-if="!scrollMode && selection.total > limit" :page="page" :go="gotoPage" :total="selection.total" :limit="limit" :page-size="limit" :on-change-page-size="onChangePageSize" />
    <div v-if="scrollMode" ref="sentinel" class="scroll-sentinel"><v-circular-progress v-if="loading && items.length > 0" indeterminate class="sm" /></div>
    <input ref="fileInput" style="display: none" type="file" accept="image/*" multiple @change="upload.uploadChanged" />
    <input ref="dirFileInput" style="display: none" type="file" accept="image/*" multiple webkitdirectory mozdirectory directory @change="upload.dirUploadChanged" />
  </div>
</template>

<script setup lang="ts">
import { proxyRefs } from 'vue'
import { imagesGQL } from '@/lib/api/query'
import { getFileUrl } from '@/lib/api/file'
import { formatFileSize } from '@/lib/format'
import type { IImage } from '@/lib/interfaces'
import { DataType } from '@/lib/data'
import { getImageSortItems, getImageGroupByItems } from '@/lib/file'
import { hasMediaMove } from '@/lib/feature'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import ImageListItem from '@/views/images/ImageListItem.vue'
import MediaPageActions from '@/components/media/MediaPageActions.vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import MediaGridItem from '@/components/media/MediaGridItem.vue'
import MediaToolbar from '@/components/media/MediaToolbar.vue'
import ImageSearchButton from '@/components/ai/ImageSearchButton.vue'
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
import { useMediaGroups } from '@/hooks/media-groups'
import { useCompactLayout } from '@/hooks/panel-layout'

const mainStore = useMainStore()
const { imageSortBy, imagesScrollPaging, imagesGroupBy, imagesCardView } = storeToRefs(mainStore)
const { app, urlTokenKey } = storeToRefs(useTempStore())
const settings = {
  sortBy: imageSortBy, sortItems: getImageSortItems(), scrollPaging: imagesScrollPaging,
  groupBy: imagesGroupBy, groupByItems: getImageGroupByItems(), cardView: imagesCardView,
}

const route = useMediaRoute(DataType.IMAGE)
const { dataType, filter, page, q, limit, gotoPage, onChangePageSize } = route
const list = useMediaList(route, {
  document: imagesGQL,
  read: (data: { images: IImage[]; imageCount?: number }) => ({
    items: withMediaFileIds(data.images, urlTokenKey.value), total: data.imageCount,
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
const deleteItem = useDeleteMediaItem()

const compact = useCompactLayout()
const { groupedItems, firstGroupedIndex, groupCheckboxState, toggleGroup, toggleGroupByText } = useMediaGroups(items, list.selection)
const view = useMediaPreviewRoute(dataType, items, loading, () => !!filter.trash)
</script>
