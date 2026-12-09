<template>
  <div class="top-app-bar">
    <v-checkbox touch-target="wrapper" :checked="allChecked" :indeterminate="!allChecked && checked" @change="toggleAllChecked" />
    <div class="title">
      <span v-if="checked">{{ $t('x_selected', { count: realAllChecked ? total.toLocaleString() : selectedIds.length.toLocaleString() }) }}</span>
      <span v-else>{{ $t('app_files') }} ({{ total }})</span>
      <download-button v-if="checked" :single="realAllChecked || selectedIds.length === 1" @download="downloadSelected" @download-each="downloadSelectedEach" @download-zip="downloadItemsZip(realAllChecked, selectedIds, '')" />
    </div>
    <v-icon-button v-if="!checked" v-tooltip="$t('refresh')" @click="refresh">
      <i-material-symbols:refresh-rounded />
    </v-icon-button>
  </div>

  <div v-if="loading && firstInit" class="scroller-wrapper app-files-list">
    <div class="scroller main-list">
      <FileSkeletonItem v-for="i in 10" :key="i" :index="i" :is-phone="compact" />
    </div>
  </div>
  <NoDataPlaceholder v-if="items.length === 0 && !loading" :placeholder-key="listError" :loading="loading" />
  <div v-else class="scroller-wrapper app-files-list">
    <div class="scroller main-list" :class="{ 'select-mode': checked }">
      <AppFileItem
        v-for="(item, index) in items"
        :key="item.id"
        :item="item"
        :index="index"
        :selected-ids="selectedIds"
        :shift-effecting-ids="shiftEffectingIds"
        :should-select="shouldSelect"
        :handle-item-click="handleItemClick"
        :handle-mouse-over="handleMouseOver"
        :toggle-select="toggleSelect"
        @click="clickItem(item)"
      />
      <div ref="sentinel" class="scroll-sentinel"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useFileAudio } from '@/hooks/file-audio'
import { useCompactLayout } from '@/hooks/panel-layout'
import { FileAction } from '@/lib/api/file-action'

import { computed, ref, watch, onActivated, onDeactivated } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { getFileUrl, getFileId, download } from '@/lib/api/file'
import { getTextFileId } from '@/lib/api/text-file'
import { isAudio, isTextFile, canOpenInBrowser, canView } from '@/lib/file'
import { openUrl } from '@/lib/browser'
import { noDataKey } from '@/lib/list'
import { useSelectable } from '@/hooks/list'
import { useDownload, useDownloadItems } from '@/hooks/files'
import type { ISource } from '@/components/lightbox/types'
import FileSkeletonItem from '@/views/files/FileSkeletonItem.vue'
import { useAppFilesData, getAppFilePath, type IAppFile } from './useAppFilesData'
import AppFileItem from './AppFileItem.vue'
import { useOpenMedia } from '@/hooks/open-media'

const compact = useCompactLayout()
const { urlTokenKey } = storeToRefs(useTempStore())

const { items, listError, total, loading, firstInit, fetch, loadMore, refresh } = useAppFilesData()

const sel = useSelectable(items)
const { selectedIds, allChecked, realAllChecked, checked, toggleAllChecked, toggleSelect, shiftEffectingIds, handleItemClick, handleMouseOver, shouldSelect, clearSelection } = sel
sel.total = total

const { downloadFile } = useDownload(urlTokenKey)
const { downloadItems: downloadItemsZip } = useDownloadItems(urlTokenKey, 'APP_FILE', clearSelection, () => 'app-files.zip')

function downloadSelected() {
  if (!realAllChecked.value && selectedIds.value.length === 1) {
    const item = items.value.find((it) => it.id === selectedIds.value[0])
    if (item) {
      downloadFile(getAppFilePath(item), item.fileName)
      clearSelection()
      return
    }
  }
  downloadItemsZip(realAllChecked.value, selectedIds.value, '')
}

async function downloadSelectedEach() {
  const selected = items.value.filter((it: IAppFile) => selectedIds.value.includes(it.id))
  for (const item of selected) {
    downloadFile(getAppFilePath(item), item.fileName)
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  clearSelection()
}

const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null

function setupObserver() {
  if (observer) { observer.disconnect(); observer = null }
  if (!sentinel.value) return
  observer = new IntersectionObserver(
    (entries) => { if (entries[0]?.isIntersecting) loadMore() },
    { rootMargin: '200px' },
  )
  observer.observe(sentinel.value)
}

watch(sentinel, (el) => { if (el) setupObserver() })

function getAppFileUrl(item: IAppFile) {
  return getFileUrl(getFileId(urlTokenKey.value, getAppFilePath(item)))
}

function getAppFileDownloadUrl(item: IAppFile) {
  const path = getAppFilePath(item)
  const fileId = getFileId(urlTokenKey.value, path)
  return getFileUrl(fileId, '', FileAction.Download)
}

const player = useFileAudio()

function clickItem(item: IAppFile) {
  const name = item.fileName
  if (isTextFile(name)) {
    const fileId = getTextFileId(urlTokenKey.value, getAppFilePath(item))
    openUrl(`/text-file?id=${encodeURIComponent(fileId)}`)
  } else if (canOpenInBrowser(name)) {
    openUrl(getAppFileUrl(item))
  } else if (isAudio(name)) {
    void player.play({ path: getAppFilePath(item), name, size: item.size })
  } else if (canView(name)) {
    viewMedia(item)
  } else {
    download(getAppFileDownloadUrl(item), name)
  }
}

const sources = computed<ISource[]>(() => items.value
  .filter(item => canView(item.fileName))
  .map(item => ({
    path: getAppFilePath(item), src: getAppFileUrl(item), name: item.fileName, size: item.size, durationMs: 0,
  })))
const { open: openMedia } = useOpenMedia(sources)

function viewMedia(item: IAppFile) {
  const targetPath = getAppFilePath(item)
  openMedia(sources.value.findIndex(source => source.path === targetPath))
}

const isActive = ref(false)
onActivated(() => {
  isActive.value = true
  fetch()
})
onDeactivated(() => {
  isActive.value = false
  observer?.disconnect()
  observer = null
})
</script>

<style lang="scss" scoped>
.scroll-sentinel {
  height: 1px;
}
</style>
