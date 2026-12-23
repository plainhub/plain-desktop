<template>
  <Sidebar2 class="card notes-list" detail>
    <ListTopBar
      :title="$t('page_title.notes')"
      :total="total"
      :selected-ids="selectedIds"
      :checked="checked"
      :all-checked="allChecked"
      :real-all-checked="realAllChecked"
      :toggle-all-checked="toggleAllChecked"
      :alert="{ limit, visible: allCheckedAlertVisible, selectRealAll, clearSelection }"
    >
      <template #bulk>
        <template v-if="filter.trash">
          <bulk-delete-button :confirming="confirmingDelete" :count="deleteCount" :loading="deleteLoading" @click="deleteItems" @confirm="doDeleteItems" @cancel="cancelDeleteItems" />
          <v-icon-button v-tooltip="$t('restore')" :loading="restoreLoading(getQuery())" @click.stop="restore(getQuery())">
            <i-material-symbols:restore-from-trash-outline-rounded />
          </v-icon-button>
        </template>
        <template v-else>
          <v-icon-button v-tooltip="$t('move_to_trash')" @click.stop="trash(getQuery())">
            <i-material-symbols:delete-outline-rounded />
          </v-icon-button>
          <BulkTagDropdown :type="dataType" :tags="tags" :items="items" :selected-ids="selectedIds" :real-all-checked="realAllChecked" :q="q" />
          <DownloadButton @download="exportNotes">
            <template #trigger>
              <v-icon-button v-tooltip="$t('export_notes')" :aria-label="$t('export_notes')">
                <i-material-symbols:export-notes-outline-rounded />
              </v-icon-button>
            </template>
          </DownloadButton>
        </template>
      </template>
      <template #actions>
        <NoteCreateButton v-if="!filter.trash"><i-lucide:plus />{{ $t('create') }}</NoteCreateButton>
      </template>
    </ListTopBar>
    <div v-if="loading && items.length === 0" class="scroller">
      <Sidebar2ItemSkeleton v-for="i in 20" :key="i" :index="i" :image="false" />
    </div>
    <VirtualList v-if="items.length" class="scroller" :data-key="'id'" :data-sources="items" :estimate-size="100" :class="{ 'select-mode': checked }">
      <template #item="{ index, item }">
        <Sidebar2ListItem
          :item="item"
          :index="index"
          :href="viewUrl(item)"
          :selected="selectedIds.includes(item.id) || item.id == route.params['id']"
          :selecting="shiftEffectingIds.includes(item.id)"
          :checkbox-checked="shiftEffectingIds.includes(item.id) ? shouldSelect : selectedIds.includes(item.id)"
          @item-click="handleItemClick($event, item, index, () => { view(item) })"
          @mouse-over="handleMouseOver($event, index)"
          @toggle-select="toggleSelect($event, item, index)"
        >
          <template #title>{{ formatNotePreview(item.title || '') || $t('meta_no_title') }}</template>
          <template #info>
            <span v-tooltip="formatDateTime(item.updatedAt)" class="time">
              {{ formatTimeAgo(item.updatedAt) }}
            </span>
            <item-tags :tags="item.tags" :type="dataType" :only-links="true" />
          </template>
        </Sidebar2ListItem>
      </template>
      <template #footer>
        <v-pagination v-if="total > limit" :page="page" :go="gotoPage" :total="total" :limit="limit" :page-size="limit" :on-change-page-size="onChangePageSize" />
      </template>
    </VirtualList>
    <NoDataPlaceholder :placeholder-key="listError" v-if="!loading && items.length === 0" :loading="loading" />
  </Sidebar2>
</template>

<script setup lang="ts">
import NoteCreateButton from './NoteCreateButton.vue'
import VirtualList from '@/components/virtualscroll'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { formatNotePreview } from '@/lib/strutil'
import { formatTimeAgo, formatDateTime } from '@/lib/format'
import { useNotesData } from './hooks/useNotesData'
import { useNotesActions } from './hooks/useNotesActions'


const {
  items, listError, filter, page, limit, q, loading, fetch, tags, dataType, route,
  selectedIds, allChecked, realAllChecked, selectRealAll, allCheckedAlertVisible,
  clearSelection, toggleAllChecked, toggleSelect, total, checked,
  shiftEffectingIds, handleItemClick, handleMouseOver, shouldSelect,
  gotoPage, onChangePageSize,
} = useNotesData(() => {
  deleteItems()
})

const {
  deleteItems, confirmingDelete, deleteCount, deleteLoading, doDeleteItems, cancelDeleteItems,
  exportNotes, getQuery, trashLoading, trash, restoreLoading, restore,
  view, viewUrl,
} = useNotesActions({ items, selectedIds, realAllChecked, q, total, clearSelection, fetch })
</script>

<style lang="scss">
.page-content :is(.main-notes, .main-note-entry).card-grid {
  flex-direction: row;
  --notes-gap: 8px;
  gap: var(--notes-gap);
  background: var(--md-sys-color-surface-container);
  border-radius: 0;

  > .card {
    background: var(--md-sys-color-surface);
  }

  > .card + .card {
    flex: 1;
    width: 0;
    min-width: 0;
  }
}

.notes-list {
  flex-shrink: 0;
  padding: 0 0 16px;

  .sidebar-drag-indicator {
    transform: translateX(var(--notes-gap));
  }

  .sidebar2-item {
    grid-template-columns: minmax(0, 1fr) auto;

    > .subtitle {
      color: var(--md-sys-color-on-surface-variant);
      align-items: start;
      margin-block-end: 16px;
    }

    .subtitle,
    .info {
      min-width: 0;
    }

    .info a {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }
}

@media (max-width: 768px) {
  .main-notes .notes-list {
    width: 100% !important;
  }
}
</style>
