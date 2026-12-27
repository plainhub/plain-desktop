<template>
  <div class="top-app-bar">
    <v-checkbox :label="$t('select_all')" touch-target="wrapper" :checked="allChecked" :indeterminate="!allChecked && checked" @change="toggleAllChecked" />
    <div class="title">
      <span v-if="bulkTrashing">{{ $t('move_to_trash') }}</span>
      <span v-else-if="selectedIds.length">{{ $t('x_selected', { count: realAllChecked ? total.toLocaleString() : selectedIds.length.toLocaleString() }) }}</span>
      <VBreadcrumb v-else :items="breadcrumbPaths" :label="$t('current_path')" :tooltip="(item, index) => index === 0 || item.path === filter.parent ? pageDetails : ''" @navigate="navigateToDir">
        <template v-if="indexed && filter.parent === rootDir" #name>{{ $t('indexed_files') }}</template>
        <template #suffix="{ current }">
          <template v-if="current"> ({{ regularTotal }})<span v-if="searchState" class="search-state"> · {{ searchState }}</span></template>
        </template>
      </VBreadcrumb>
      <template v-if="checked">
        <v-icon-button v-if="!inZip" v-tooltip="$t('copy_to')" :aria-label="$t('copy_to')" @click.stop="copyItems"><i-material-symbols:content-copy-outline-rounded /></v-icon-button>
        <v-icon-button v-if="!inZip" v-tooltip="$t('move_to')" :aria-label="$t('move_to')" @click.stop="moveItems"><i-material-symbols:drive-file-move-outline-rounded /></v-icon-button>
        <v-icon-button v-if="!inZip" v-tooltip="$t('share_link')" :aria-label="$t('share_link')" :disabled="bulkTrashing" @click.stop="shareSelectedItems">
          <i-lucide:link />
        </v-icon-button>
        <v-icon-button :aria-label="$t('move_to_trash')" v-if="!inZip" v-tooltip="$t('move_to_trash')" :loading="bulkTrashing" @click.stop="trashItems">
          <i-material-symbols:delete-outline-rounded />
        </v-icon-button>
        <download-button :single="selectedIds.length === 1" :loading="downloadLoading" @download="downloadSelectedItems" @download-each="downloadSelectedItems" @download-zip="downloadZipItems" />
      </template>
    </div>
    <div v-if="!compact && !checked" class="actions">
      <FilesActionButtons v-bind="actionButtonProps" />
    </div>
  </div>

  <div v-if="compact && !checked" class="secondary-actions">
    <FilesActionButtons v-bind="actionButtonProps" />
  </div>

  <PasteUpload v-if="filter.parent && !inZip" :dir="filter.parent" />
  <div class="scroller-wrapper" @dragover.stop.prevent="fileDragEnter">
    <div v-show="dropping" class="drag-mask" @drop.stop.prevent="dropFiles2" @dragleave.stop.prevent="fileDragLeave">{{ $t('release_to_send_files') }}</div>
    <div v-if="loading && firstInit && !pendingUploads.length" class="scroller main-list">
      <FileSkeletonItem v-for="i in 20" :key="i" :index="i" :is-phone="compact" />
    </div>
    <VirtualList ref="uploadScroller" v-if="items.length || pendingUploads.length" class="scroller main-list" :class="{ 'system-files-list': systemItems.length > 0 }" :data-key="'id'" :data-sources="rows" :estimate-size="rowHeight" :keeps="renderedRows">
      <template v-if="systemItems.length" #header>
        <SystemFilesHeader :count="systemItems.length" :expanded="systemExpanded" @toggle="systemExpanded = !systemExpanded" />
      </template>
      <template #item="{ index, item }">
        <PageUploadItem v-if="index < pendingUploads.length" :key="item.id" :item="item" kind="file" :compact="compact" />
        <div v-else :class="{ 'system-file-row': systemItems.length && item.isSystem, 'system-file-last': systemItems.length && index - pendingUploads.length === systemItems.length - 1 }">
          <FileListItem
            :item="item" :index="index - pendingUploads.length" :selected-ids="selectedIds" :shift-effecting-ids="shiftEffectingIds"
            :should-select="shouldSelect" :is-phone="compact"
            :in-zip="inZip" :handle-item-click="handleItemClick"
            :handle-mouse-over="handleMouseOver" :toggle-select="toggleSelect"
            :view-item="viewItem" :click-item="clickItem"
            :deleting="trashingIds.get(item.id)" :collapsing="collapsingIds.includes(item.id)"
            @download-dir="downloadDir" @download-file="downloadFile" @save-as="downloadFileAs" @upload-files="uploadFilesClick"
            @upload-dir="uploadDirClick" @trash-item="trashItem" @duplicate-item="duplicateItem" @move-item="moveItem"
            @copy-item="copyItem" @share-link="shareLinkItem" @rename-item="renameItemClick"
            @add-to-favorites="addToFavoritesClick" />
        </div>
      </template>
    </VirtualList>
    <NoDataPlaceholder :placeholder-key="listError" v-if="!loading && items.length === 0 && !pendingUploads.length" :loading="loading" :access="app.access" :device-type="app.deviceType" feature="FILES" />
    <input ref="fileInput" style="display: none" type="file" multiple @change="uploadChanged" />
    <input ref="dirFileInput" style="display: none" type="file" multiple webkitdirectory mozdirectory directory @change="dirUploadChanged" />
  </div>
</template>

<script setup lang="ts">
import PageUploadItem from '@/components/PageUploadItem.vue'
import { usePageUploads } from '@/hooks/page-uploads'
import PasteUpload from '@/components/PasteUpload'
import { fileRowEstimate } from './FileItemLayout.vue'
import { useCompactLayout } from '@/hooks/panel-layout'
import { computed, watch } from 'vue'
import VBreadcrumb from '@/components/base/VBreadcrumb.vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { useMainStore } from '@/stores/main'
import { getSortItems, isZipPath } from '@/lib/file'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { refreshVolumeSizesGQL, initMutation } from '@/lib/api/mutation'
import { showActionError } from '@/hooks/show-action-error'
import { useCreateDir, useRename, useVolumes, useDownload, useFileLightbox } from '@/hooks/files'
import { useDragDropUpload, useFileUpload } from '@/hooks/upload'
import { useSelectable } from '@/hooks/list'
import { useFilesKeyEvents } from '@/hooks/key-events'
import { openModal } from '@/components/modal'
import KeyboardShortcutsModal from '@/components/KeyboardShortcutsModal.vue'
import { filesKeyboardShortcuts } from '@/lib/shortcuts/files'
import VirtualList from '@/components/virtualscroll'
import { useVirtualRowCount } from '@/hooks/device'
import { useFilesData } from './hooks/useFilesData'
import { useFilesBreadcrumb } from './hooks/useFilesBreadcrumb'
import { useFileTransfer } from './hooks/useFileTransfer'
import { useFilesActions } from './hooks/useFilesActions'
import { useFilesNavigation } from './hooks/useFilesNavigation'
import { useFilesEvents } from './hooks/useFilesEvents'
import { useFileIndexStatus } from './hooks/useFileIndexStatus'
import { useSystemFiles } from './hooks/useSystemFiles'
import SystemFilesHeader from './SystemFilesHeader.vue'

const compact = useCompactLayout()
const rowHeight = computed(() => fileRowEstimate(compact.value))
const renderedRows = useVirtualRowCount(rowHeight)
const { t } = useI18n()
const tempStore = useTempStore()
const { app, urlTokenKey, uploads } = storeToRefs(tempStore)
const { systemFilesExpanded } = storeToRefs(useMainStore())
const sortItems = getSortItems()

// --- Data & fetch ---
const { filter, q, items, listError, loading, firstInit, refreshing, sorting, isActive, rootDir, indexed, fileSortBy, totalRef, buildQ, applyRouteQuery, fetch, route, cancel, searchStatus } = useFilesData()

const { expanded: systemExpanded, visibleItems, systemItems } = useSystemFiles(
  items, () => filter.parent,
  () => !indexed.value && !filter.text && !q.value.includes('file_size:') && !filter.parent.includes('!zip!/'),
  systemFilesExpanded,
)
const regularTotal = computed(() => Math.max(0, totalRef.value - systemItems.value.length))

// --- Selection ---
const { selectedIds, allChecked, realAllChecked, clearSelection, toggleAllChecked, toggleSelect, total, checked, shiftEffectingIds, handleItemClick, handleMouseOver, selectAll, shouldSelect } =
  useSelectable(visibleItems)
watch(() => systemItems.value.length ? visibleItems.value.length : totalRef.value, (v) => { total.value = v }, { immediate: true })
watch(systemExpanded, clearSelection)

// --- Shared hooks ---
const { dropping, fileDragEnter, fileDragLeave, dropFiles } = useDragDropUpload(uploads)
const { createPath, createVariables, createMutation } = useCreateDir(urlTokenKey, items)
const { renameItem, renameDone, renameMutation, renameVariables } = useRename(() => { fetch() })
const { storageVolumes } = useVolumes()
const { downloadFile, downloadFileAs, downloadDir, downloadFiles, downloadEach } = useDownload(urlTokenKey)
const view = useFileLightbox(visibleItems)
const { input: fileInput, upload: uploadFiles, uploadChanged } = useFileUpload(uploads)
const { input: dirFileInput, upload: uploadDir, uploadChanged: dirUploadChanged } = useFileUpload(uploads)

// --- Breadcrumb ---
const { breadcrumbPaths, getPageStats } = useFilesBreadcrumb(filter, rootDir, storageVolumes, t)
const { progress: indexProgress, error: indexError } = useFileIndexStatus(indexed)
const searchState = computed(() => {
  if (!indexed.value) return searchStatus.value === 'idle' ? '' : t(`directory_search_${searchStatus.value}`)
  if (indexError.value) return t('index_state_failed')
  const state = indexProgress.value?.state
  const status = { QUEUED: 'pending', IDLE: 'completed', RUNNING: 'running', PAUSED: 'paused', STOPPED: 'CANCELED', FAILED: 'FAILED' } as const
  return t(`index_state_${state ? status[state] : 'pending'}`)
})
const pageDetails = computed(() => {
  const details = [getPageStats()]
  if (indexed.value) {
    details.push(t('index_search_scope_hint'))
    if (indexError.value || indexProgress.value?.error) details.push(indexError.value || indexProgress.value?.error || '')
  } else if (searchStatus.value !== 'idle') details.push(t('directory_search_scope_hint'))
  return details.filter(Boolean).join('\n')
})

// --- Navigation ---
const { navigateToDir, toggleShowHidden, clickItem, viewItem } = useFilesNavigation({
  filter, rootDir, urlTokenKey, buildQ, clearSelection, view, downloadFile, items: visibleItems,
})

// --- Actions ---
const {
  downloadLoading, downloadSelectedItems, downloadZipItems, trashItems, trashItem,
  trashingIds, collapsingIds, bulkTrashing,
  shareLinkItem, shareSelectedItems, renameItemClick, createDir,
  addToFavoritesClick, onDeleted,
} = useFilesActions({
  items, total: totalRef, selectedIds, clearSelection, filter, rootDir, t,
  fetch, downloadEach, downloadFiles,
  createPath, createVariables, createMutation, renameItem, renameMutation, renameVariables, renameDone,
})

const { copyItems, moveItems, duplicateItem, copyItem, moveItem } = useFileTransfer(
  visibleItems, selectedIds, clearSelection, filter, isActive, fetch,
)

// --- Keyboard ---
const { keyDown: pageKeyDown, keyUp: pageKeyUp } = useFilesKeyEvents(selectAll, clearSelection, trashItems)

// --- Events & lifecycle ---
useFilesEvents({
  isActive, fileSortBy, routeFullPath: () => route.path === '/files' ? route.fullPath : null, applyRouteQuery, fetch,
  refreshing, sorting, onDeleted, pageKeyDown, pageKeyUp, parentDir: () => filter.parent,
})

// --- Toolbar helpers ---
function sort(value: string) { if (fileSortBy.value !== value) { sorting.value = true; fileSortBy.value = value } }
const refreshVolumeSizes = initMutation({ document: refreshVolumeSizesGQL }, showActionError)
function refreshCurrentDir() {
  if (searchStatus.value === 'running') { cancel(); return }
  refreshing.value = true; fetch()
  void refreshVolumeSizes.mutate({})
}
function openKeyboardShortcuts() { openModal(KeyboardShortcutsModal, { title: t('keyboard_shortcuts'), shortcuts: filesKeyboardShortcuts }) }
function uploadFilesClick(dir: string) { uploadFiles(dir) }
function uploadDirClick(dir: string) { uploadDir(dir) }
function dropFiles2(e: DragEvent) { dropFiles(e, filter.parent, () => true) }

const inZip = computed(() => isZipPath(filter.parent))

const pendingUploads = usePageUploads(items, () => !inZip.value)
const rows = computed(() => pendingUploads.value.length ? [...pendingUploads.value, ...visibleItems.value] : visibleItems.value)

const actionButtonProps = computed(() => ({
  currentDir: filter.parent,
  inZip: inZip.value,
  refreshing: refreshing.value,
  searching: searchStatus.value === 'running',
  sorting: sorting.value,
  sortItems,
  fileSortBy: fileSortBy.value,
  showHidden: filter.showHidden,
  onCreateDir: createDir,
  onUploadFiles: uploadFilesClick,
  onUploadDir: uploadDirClick,
  onRefreshCurrentDir: refreshCurrentDir,
  onSort: sort,
  onOpenKeyboardShortcuts: openKeyboardShortcuts,
  onToggleShowHidden: toggleShowHidden,
}))
</script>

<style lang="scss" scoped>
.search-state { color: var(--md-sys-color-on-surface-variant); font-size: 0.875rem; font-weight: 400; }

</style>

<style scoped>
.system-files-list {
  gap: 0;
}
.system-file-row {
  margin-inline: 16px;
  background: var(--md-sys-color-surface-container);
}
.system-file-row :deep(.selectable-card),
.system-file-row :deep(.list-item-phone) {
  margin-inline: 0;
  margin-bottom: 0;
  border-radius: 0;
}
.system-file-last {
  border-radius: 0 0 8px 8px;
  margin-bottom: 8px;
  overflow: hidden;
}
</style>
