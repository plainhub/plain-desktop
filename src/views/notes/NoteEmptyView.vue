<template>
  <div class="card note-empty-page">
    <div class="empty-icon" aria-hidden="true"><i-lucide:notebook-pen /></div>
    <h2>{{ $t('no_note_selected') }}</h2>
    <template v-if="!trash">
      <p>{{ $t('select_or_create_note') }}</p>
      <NoteCreateButton>{{ $t('new_note') }}</NoteCreateButton>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useSearch } from '@/hooks/search'
import { decodeBase64 } from '@/lib/strutil'
import type { IFilter } from '@/lib/interfaces'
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
  align-items: center;
  justify-content: safe center;
  text-align: center;
  overflow: auto;
  gap: 16px;

  .empty-icon {
    display: grid;
    place-items: center;
    width: 80px;
    height: 80px;
    flex-shrink: 0;
    border-radius: 24px;
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-primary);
    font-size: 2rem;
  }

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

@media (max-width: 768px) {
  .note-empty-page {
    display: none;
  }
}
</style>
