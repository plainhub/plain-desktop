<template>
  <PasteUpload v-if="uploadMenu?.dir && !filter.trash" :dir="uploadMenu.dir" :accept="uploadMenu.fileFilter" />
  <MediaToolbar
    page-title="page_title.docs"
    :selection="selection" :actions="actions" :download="download"
    :filter-trash="!!filter.trash" :limit="limit" :show-secondary="false"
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
  </MediaToolbar>

  <div ref="uploadScroller" class="scroll-content" @dragover.stop.prevent="upload.fileDragEnter">
    <div v-show="dropping" class="drag-mask" @drop.stop.prevent="upload.onDrop" @dragleave.stop.prevent="upload.fileDragLeave">{{ $t('release_to_send_files') }}</div>
    <div class="main-list" :class="{ 'select-mode': selection.checked }">
      <PageUploadItem v-for="task in pendingUploads" :key="task.id" :item="task" kind="doc" />
      <template v-if="loading && items.length === 0 && !pendingUploads.length">
        <DocSkeletonItem v-for="i in 20" :key="i" :index="i" />
      </template>
      <DocListItem
        v-for="(item, i) in items"
        :key="item.id"
        :item="item"
        :index="i"
        :selected-ids="selection.selectedIds"
        :shift-effecting-ids="selection.shiftEffectingIds"
        :should-select="selection.shouldSelect"
        :filter="filter"
        :data-type="dataType"
        :trash-loading="actions.trashLoading"
        :restore-loading="actions.restoreLoading"
        :trash="actions.trash"
        :restore="actions.restore"
        :delete-item="deleteDocItem"
        :buckets-map="bucketsMap"
        :view-bucket="viewBucket"
        :tags="tags"
        :handle-item-click="selection.handleItemClick"
        :handle-mouse-over="selection.handleMouseOver"
        :toggle-select="selection.toggleSelect"
        @download-file="download.downloadFile"
        @open-file="openFile"
        @rename-item="renameItem"
        @duplicate-item="duplicateItem"
      />
    </div>
    <NoDataPlaceholder v-if="!loading && items.length === 0 && !pendingUploads.length" :loading="loading" :access="app.access" :device-type="app.deviceType" :placeholder-key="listError" feature="DOCS" />
    <v-pagination v-if="!scrollMode && selection.total > limit" :page="page" :go="gotoPage" :total="selection.total" :limit="limit" :page-size="limit" :on-change-page-size="onChangePageSize" />
    <div v-if="scrollMode" ref="sentinel" class="scroll-sentinel"></div>
    <input ref="fileInput" style="display: none" type="file" multiple accept=".doc,.docx,.xls,.xlsx,.ppt,.pptx,.pdf,.txt,.md,.csv,.json,.xml,.js,.ts,.py,.java,.kt,.swift,.c,.cpp,.h,.cs,.go,.rs,.rb,.sh,.yaml,.yml,.toml,.ini,.cfg,.log" @change="upload.uploadChanged" />
    <input ref="dirFileInput" style="display: none" type="file" multiple webkitdirectory mozdirectory directory @change="upload.dirUploadChanged" />
  </div>
</template>

<script setup lang="ts">
import PageUploadItem from '@/components/PageUploadItem.vue'
import { usePageUploads } from '@/hooks/page-uploads'
import PasteUpload from '@/components/PasteUpload'
import { showActionError } from '@/hooks/show-action-error'
import { proxyRefs } from 'vue'
import { docsGQL } from '@/lib/api/query'
import { deleteMediaItemsGQL, initMutation } from '@/lib/api/mutation'
import type { IDoc } from '@/lib/interfaces'
import { DataType } from '@/lib/data'
import { getSortItems } from '@/lib/file'
import { hasMediaMove } from '@/lib/feature'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import emitter from '@/plugins/eventbus'
import MediaPageActions from '@/components/media/MediaPageActions.vue'
import MediaToolbar from '@/components/media/MediaToolbar.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import DocListItem from './DocListItem.vue'
import DocSkeletonItem from './DocSkeletonItem.vue'
import { useDocsActions } from './hooks/useDocsActions'
import { useTempStore } from '@/stores/temp'
import { useMediaRoute } from '@/hooks/media-route'
import { useMediaList } from '@/hooks/media-list'
import { useMediaUpdates } from '@/hooks/media-updates'
import { useMediaSelectionActions } from '@/hooks/media-selection'
import { useMediaDownload } from '@/hooks/media-download'
import { useMediaPageUpload } from '@/hooks/media-page-upload'

const mainStore = useMainStore()
const { docSortBy, docsScrollPaging } = storeToRefs(mainStore)
const { app, urlTokenKey } = storeToRefs(useTempStore())
const settings = {
  sortBy: docSortBy, sortItems: getSortItems(), scrollPaging: docsScrollPaging,
}

const route = useMediaRoute(DataType.DOC)
const { dataType, filter, page, q, limit, gotoPage, onChangePageSize } = route
const list = useMediaList(route, {
  document: docsGQL,
  read: (data: { items: IDoc[]; total?: number }) => data,
}, settings)
useMediaUpdates(route, list)

const { items, loading, listError, scrollMode, sentinel } = list
const { buckets, tags, bucketsMap, viewBucket } = list.catalog
const selection = proxyRefs(list.selection)
const actions = proxyRefs(useMediaSelectionActions(route, list.selection))
const download = useMediaDownload(route, items, list.selection)
const upload = useMediaPageUpload(dataType, filter, buckets)
const { fileInput, dirFileInput, dropping, uploadMenu } = upload
const pendingUploads = usePageUploads(items, () => !filter.trash)

const { openFile, deleteItem: deleteDocFile, renameItem, duplicateItem } = useDocsActions(items, urlTokenKey, list.refresh)
const { mutate: deleteTrashedDoc } = initMutation({ document: deleteMediaItemsGQL }, showActionError)

async function deleteDocItem(item: IDoc): Promise<boolean> {
  if (!filter.trash) return deleteDocFile(item)
  const query = `ids:${item.id}`
  if (!await deleteTrashedDoc({ type: dataType, query })) return false
  emitter.emit('media_items_actioned', { type: dataType, action: 'DELETE', id: item.id, query })
  return true
}
</script>
