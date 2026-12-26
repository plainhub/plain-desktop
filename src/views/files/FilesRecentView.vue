<template>
  <div class="top-app-bar">
    <v-checkbox :label="$t('select_all')" touch-target="wrapper" :checked="allChecked" :indeterminate="!allChecked && checked" @change="toggleAllChecked" />
    <span v-if="selectedIds.length">{{ $t('x_selected', { count: realAllChecked ? total.toLocaleString() : selectedIds.length.toLocaleString() }) }}</span>
    <span v-else>{{ $t('recent_files') }} ({{ total.toLocaleString() }})</span>
    <template v-if="checked">
      <download-button :single="selectedIds.length === 1" @download="downloadSelectedItems" @download-each="downloadSelectedItems" @download-zip="downloadZipItems" />
    </template>
  </div>
  <div v-if="loading && items.length === 0" class="scroller main-list">
    <FileSkeletonItem v-for="i in 20" :key="i" :index="i" :is-phone="compact" recent />
  </div>
  <VirtualList v-if="items.length > 0" class="scroller main-list" :data-key="'id'" :data-sources="items" :estimate-size="fileRowEstimate(compact)">
    <template #item="{ index, item }">
      <FilePreviewListItem :key="item.id" :item="item" :index="index" :is-phone="compact" :list="list" />
    </template>
  </VirtualList>
  <NoDataPlaceholder v-if="!loading && items.length === 0" :placeholder-key="listError" :loading="loading" :access="app.access" :device-type="app.deviceType" feature="FILES" />
</template>

<script setup lang="ts">
import { fileRowEstimate } from './FileItemLayout.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import VirtualList from '@/components/virtualscroll'
import FilePreviewListItem from './FilePreviewListItem.vue'
import { useFilesRecent } from '@/hooks/files-recent'

const {
  app, items, list, listError, loading, compact, downloadSelectedItems, downloadZipItems,
} = useFilesRecent()
const { selectedIds, allChecked, realAllChecked, checked, total, toggleAllChecked } = list.selection
</script>
