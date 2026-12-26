<template>
  <div class="top-app-bar">
    <v-checkbox :label="$t('select_all')" touch-target="wrapper" :checked="selection.allChecked" :indeterminate="!selection.allChecked && selection.checked" @change="selection.toggleAllChecked" />
    <div class="title">
      <span v-if="selectedCount > 0">{{ $t('x_selected', { count: (selection.realAllChecked ? selection.total : selectedCount).toLocaleString() }) }}</span>
      <span v-else>{{ $t(pageTitle) }} ({{ selection.total.toLocaleString() }})</span>
      <template v-if="selection.checked">
        <template v-if="filterTrash">
          <bulk-delete-button :confirming="actions.confirmingDelete" :count="actions.deleteCount" :loading="actions.deleteLoading" @click="actions.deleteItems" @confirm="actions.doDeleteItems" @cancel="actions.cancelDeleteItems" />
          <v-icon-button :aria-label="$t('restore')" v-tooltip="$t('restore')" :loading="actions.restoreLoading(actions.query)" @click.stop="actions.restoreSelected"><i-material-symbols:restore-from-trash-outline-rounded /></v-icon-button>
        </template>
        <template v-else>
          <v-icon-button :aria-label="$t('move_to_trash')" v-tooltip="$t('move_to_trash')" :loading="actions.trashLoading(actions.query)" @click.stop="actions.trashSelected"><i-material-symbols:delete-outline-rounded /></v-icon-button>
          <slot name="tag-action" />
        </template>
        <download-button :single="selection.realAllChecked || selectedCount === 1" @download="download.selected" @download-each="download.each" @download-zip="download.selected" />
        <slot v-if="!filterTrash" name="extra-actions" />
      </template>
    </div>
    <div class="actions"><slot name="actions" /></div>
  </div>
  <div v-if="showSecondary" class="secondary-actions"><slot name="secondary" /></div>
  <all-checked-alert
    :limit="limit"
    :total="selection.total"
    :all-checked-alert-visible="selection.allCheckedAlertVisible"
    :real-all-checked="selection.realAllChecked"
    :select-real-all="selection.selectRealAll"
    :clear-selection="selection.clearSelection"
  />
</template>

<script setup lang="ts">
import { computed, type ShallowUnwrapRef } from 'vue'
import type { useSelectable } from '@/hooks/list'
import type { useMediaDownload } from '@/hooks/media-download'
import type { useMediaSelectionActions } from '@/hooks/media-selection'

const props = defineProps<{
  pageTitle: string
  selection: ShallowUnwrapRef<ReturnType<typeof useSelectable>>
  actions: ShallowUnwrapRef<ReturnType<typeof useMediaSelectionActions>>
  download: ReturnType<typeof useMediaDownload>
  filterTrash: boolean
  limit: number
  showSecondary: boolean
}>()
const selectedCount = computed(() => props.selection.selectedIds.length)
</script>
