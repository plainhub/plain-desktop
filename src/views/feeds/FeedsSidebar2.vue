<template>
  <Sidebar2 class="card" detail :inert="switching">
    <ListTopBar
      :title="$t('page_title.feeds')"
      :total="total"
      :selected-ids="selectedIds"
      :checked="checked"
      :all-checked="allChecked"
      :real-all-checked="realAllChecked"
      :toggle-all-checked="toggleAllChecked"
      :alert="{ limit, visible: allCheckedAlertVisible, selectRealAll, clearSelection }"
    >
      <template #bulk>
        <bulk-delete-button :confirming="confirmingDelete" :count="deleteCount" :loading="deleteLoading" @click="deleteItems" @confirm="doDeleteItems" @cancel="cancelDeleteItems" />
        <BulkTagDropdown :type="dataType" :tags="tags" :items="items" :selected-ids="selectedIds" :real-all-checked="realAllChecked" :q="q" />
        <FeedSaveToNotesButton :query="selectionQueryForWrite(realAllChecked, q, selectedIds)" />
      </template>
      <template #actions>
        <v-icon-button v-tooltip="$t('sync_feeds')" :loading="feedsSyncing" @click.prevent="syncFeeds">
          <i-material-symbols:sync-rounded />
        </v-icon-button>
      </template>
    </ListTopBar>
    <div v-if="showSkeleton" class="scroller">
      <Sidebar2ItemSkeleton v-for="i in 20" :key="i" :index="i" />
    </div>
    <VirtualList v-if="items.length > 0" :key="displayedQuery" class="scroller" :data-key="'id'" :data-sources="items" :estimate-size="100" :keeps="renderedRows" @tobottom="loadMore">
      <template #item="{ index, item }">
        <Sidebar2ListItem
          :item="item"
          :index="index"
          :href="viewUrl(item)"
          :selected="selectedIds.includes(item.id) || item.id == route.params.id"
          :selecting="shiftEffectingIds.includes(item.id)"
          :checkbox-checked="shiftEffectingIds.includes(item.id) ? shouldSelect : selectedIds.includes(item.id)"
          @item-click="handleItemClick($event, item, index, () => { view(item) })"
          @mouse-over="handleMouseOver($event, index)"
          @toggle-select="toggleSelect($event, item, index)"
        >
          <template #title>{{ item.title || $t('no_content') }}</template>
          <template #info>
            <a @click.stop.prevent="viewFeed(feedsMap[item.feedId])">{{ feedsMap[item.feedId]?.name }}</a>
            <span>·</span>
            <span v-tooltip="formatDateTime(item.publishedAt)" class="time">
              {{ formatTimeAgo(item.publishedAt) }}
            </span>
            <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
          </template>
          <template #end>
            <img v-if="item.image" class="image" :src="imageUrl(item.image)" />
          </template>
        </Sidebar2ListItem>
      </template>
      <template #footer>
        <v-circular-progress v-if="!noMore" indeterminate class="sm" />
      </template>
    </VirtualList>
    <NoDataPlaceholder :placeholder-key="listError" v-if="!listLoading && !switching && items.length === 0" :loading="listLoading" />
  </Sidebar2>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { formatTimeAgo, formatDateTime } from '@/lib/format'
import { resolveFileUrlByPath } from '@/lib/api/file'
import type { IFeedEntry } from '@/lib/interfaces'
import { createNativeResourceOwner, isExternalReference, type NativeResourceOwner } from '@/hooks/native-resource-url'
import { useTempStore } from '@/stores/temp'
import { selectionQueryForWrite } from '@/hooks/list'
import VirtualList from '@/components/virtualscroll'
import { useVirtualRowCount } from '@/hooks/device'
import { useFeedEntriesData } from './hooks/useFeedEntriesData'
import { useFeedEntriesActions } from './hooks/useFeedEntriesActions'

const tempStore = useTempStore()
const renderedRows = useVirtualRowCount(100)

const {
  items, filter, q, tags, feedsMap, feedsSyncing,
  listError, listLoading, displayedQuery, switching, loadMore, noMore, fetch, dataType, route, limit,
  selectedIds, allChecked, realAllChecked, selectRealAll, allCheckedAlertVisible,
  clearSelection, toggleAllChecked, toggleSelect, total, checked,
  shiftEffectingIds, handleItemClick, handleMouseOver, shouldSelect,
} = useFeedEntriesData(() => {
  deleteItems()
})

const showSkeleton = ref(false)
watch(() => listLoading.value && items.value.length === 0, (loading, _, onCleanup) => {
  showSkeleton.value = false
  if (loading) {
    const timer = setTimeout(() => { showSkeleton.value = true }, 100)
    onCleanup(() => clearTimeout(timer))
  }
}, { immediate: true, flush: 'sync' })

const {
  deleteItems, confirmingDelete, deleteCount, deleteLoading, doDeleteItems, cancelDeleteItems, syncFeeds,
  viewUrl, view, viewFeed,
} = useFeedEntriesActions({ selectedIds, realAllChecked, q, total, tags, items, clearSelection, fetch })

const imageUrls = ref<Record<string, string>>({})
const resources = new Map<string, { owner: NativeResourceOwner; url: Promise<string> }>()
let refreshToken = 0

function imageUrl(reference: string) {
  return imageUrls.value[reference] ?? ''
}

async function refreshImages(entries: IFeedEntry[]) {
  const token = ++refreshToken
  const wanted = [...new Set(entries.map((entry) => entry.image).filter((reference) => !!reference))]
  const previous = [...resources.values()]
  resources.clear()
  for (const reference of wanted) {
    if (isExternalReference(reference)) continue
    const owner = createNativeResourceOwner()
    resources.set(reference, { owner, url: resolveFileUrlByPath(owner, tempStore.urlTokenKey, reference, undefined, '&size=SM') })
  }
  for (const resource of previous) void resource.owner.dispose()
  const resolved: Record<string, string> = {}
  await Promise.all(wanted.map(async (reference) => {
    if (isExternalReference(reference)) {
      resolved[reference] = reference
      return
    }
    const resource = resources.get(reference)!
    try {
      resolved[reference] = await resource.url
    } catch (error) {
      if (resources.get(reference) === resource) {
        resources.delete(reference)
        void resource.owner.dispose()
      }
      if (token === refreshToken) console.warn('[FeedsSidebar2] Failed to load image', error)
    }
  }))
  if (token === refreshToken) imageUrls.value = resolved
}

watch(items, (entries) => void refreshImages(entries), { immediate: true })

onBeforeUnmount(() => {
  refreshToken++
  for (const resource of resources.values()) void resource.owner.dispose()
  resources.clear()
})
</script>
