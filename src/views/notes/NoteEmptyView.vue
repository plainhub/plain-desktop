<template>
  <EmptyDetailCard class="note-empty-page">
    <template #icon><i-lucide:notebook-pen /></template>
    <h2>{{ $t('no_note_selected') }}</h2>
    <template v-if="!trash">
      <p>{{ $t('select_or_create_note') }}</p>
      <NoteCreateButton>{{ $t('new_note') }}</NoteCreateButton>
    </template>
  </EmptyDetailCard>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useSearch } from '@/hooks/search'
import { decodeBase64 } from '@/lib/strutil'
import type { IFilter } from '@/lib/interfaces'
import EmptyDetailCard from '@/components/EmptyDetailCard.vue'
import NoteCreateButton from './NoteCreateButton.vue'

const route = useRoute()
const { parseQ } = useSearch()
const trash = computed(() => {
  const filter: IFilter = { tagIds: [] }
  parseQ(filter, decodeBase64(route.query.q?.toString() ?? ''))
  return filter.trash
})
</script>

<style scoped lang="scss">
.note-empty-page {
  h2 {
    margin: 0;
    font-size: 1.125rem;
    font-weight: 600;
  }

  p {
    margin: 0;
    font-size: 0.875rem;
    color: var(--md-sys-color-on-surface-variant);
  }

  .note-create {
    min-height: 48px;
    font-size: 1rem;
    font-weight: 600;
    background: var(--md-sys-color-surface-container-lowest);
    color: var(--md-sys-color-on-surface);
  }
}
</style>
