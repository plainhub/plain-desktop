<template>
  <div class="action-buttons">
    <TagRelationsDropdown :type="dataType" :tags="tags" :item="{ key: entry.id }" :selected="entry.tags ?? []" />
    <v-icon-button :aria-label="$t('sync_content')" v-tooltip="$t('sync_content')" :loading="syncContentLoading" @click.prevent="$emit('syncContent')">
      <i-material-symbols:sync-rounded />
    </v-icon-button>
    <a :aria-label="$t('view_original_article')" v-tooltip="$t('view_original_article')" :href="entry?.url" class="btn-icon" target="_blank">
      <span class="btn-icon sm" aria-hidden="true">
        <i-material-symbols:open-in-new-rounded />
      </span>
    </a>
    <FeedSaveToNotesButton :key="entry.id" :query="`ids:${entry.id}`" class="sm" />
    <v-icon-button :aria-label="$t('print')" v-tooltip="$t('print')" class="sm" @click.prevent="$emit('print')">
      <i-material-symbols:print-outline-rounded />
    </v-icon-button>
    <v-dropdown v-model="fontSizeMenuVisible">
      <template #trigger>
        <v-icon-button :aria-label="$t('font_size')" v-tooltip="$t('font_size')" class="sm">
          <i-material-symbols:format-size-rounded />
        </v-icon-button>
      </template>
      <button type="button" class="dropdown-item" @click="$emit('decreaseFontSize')">
        <i-material-symbols:text-decrease-rounded />
        {{ $t('decrease_font_size') }}
      </button>
      <button type="button" class="dropdown-item" @click="$emit('increaseFontSize')">
        <i-material-symbols:text-increase-rounded />
        {{ $t('increase_font_size') }}
      </button>
      <button type="button" class="dropdown-item" @click="$emit('resetFontSize')">
        <i-material-symbols:refresh-rounded />
        {{ $t('reset_font_size') }}
      </button>
    </v-dropdown>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { IFeedEntryDetail, ITag } from '@/lib/interfaces'

interface Props {
  entry: IFeedEntryDetail
  tags: ITag[]
  dataType: string
  syncContentLoading: boolean
}

defineProps<Props>()

defineEmits<{
  syncContent: []
  print: []
  decreaseFontSize: []
  increaseFontSize: []
  resetFontSize: []
}>()

const fontSizeMenuVisible = ref(false)
</script>

<style lang="scss" scoped>
.action-buttons {
  display: flex;
  align-items: center;
  gap: 4px;
}
</style> 