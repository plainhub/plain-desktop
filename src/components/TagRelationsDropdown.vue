<template>
  <v-dropdown v-model="visible" @click.stop>
    <template #trigger>
      <v-icon-button v-tooltip="$t('add_to_tags')" class="sm">
        <i-material-symbols:label-outline-rounded />
      </v-icon-button>
    </template>
    <div class="tag-picker" @click.stop>
      <div class="tag-picker-search">
        <input
          v-model="query"
          type="text"
          :placeholder="$t('search_or_create')"
          class="search-input"
          @click.stop
        />
      </div>
      <div class="tag-picker-list">
        <div
          v-for="tag in filteredTags"
          :key="tag.id"
          class="tag-picker-item"
          :class="{ 'is-loading': loading }"
          @click="toggleTag(tag)"
        >
          <v-checkbox class="tag-checkbox" :checked="selectedTagIds.includes(tag.id)" />
          <span class="tag-name">{{ tag.name }}</span>
        </div>
        <div v-if="canCreate" class="tag-picker-item create-item" @click="createAndAdd">
          <i-material-symbols:add class="add-icon" />
          {{ $t('create') }}: "{{ query }}"
        </div>
        <div v-if="filteredTags.length === 0 && !canCreate" class="tag-picker-empty">{{ $t('no_data') }}</div>
      </div>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import '@/styles/tag-picker.scss'
import { showActionError } from '@/hooks/show-action-error'
import { computed, ref, type PropType } from 'vue'
import { initMutation, updateTagRelationsGQL, createTagGQL } from '@/lib/api/mutation'
import type { ITag, ITagRelationItem } from '@/lib/interfaces'
import emitter from '@/plugins/eventbus'

const props = defineProps({
  type: { type: String, required: true },
  tags: { type: Array as PropType<ITag[]>, default: () => [] },
  item: { type: Object as PropType<ITagRelationItem>, required: true },
  selected: { type: Array as PropType<ITag[]>, default: () => [] },
})

const visible = ref(false)
const query = ref('')

const selectedTagIds = computed(() => props.selected.map((it) => it.id))

const filteredTags = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? props.tags.filter((t) => t.name.toLowerCase().includes(q)) : props.tags
})

const canCreate = computed(() => {
  const q = query.value.trim()
  return q.length > 0 && !props.tags.some((t) => t.name.toLowerCase() === q.toLowerCase())
})

const { mutate, loading, onDone } = initMutation({ document: updateTagRelationsGQL }, showActionError)

onDone(() => {
  emitter.emit('item_tags_updated', { item: props.item, type: props.type })
  emitter.emit('refetch_tags', props.type)
})

function toggleTag(tag: ITag) {
  if (loading.value) return
  const selected = selectedTagIds.value.includes(tag.id)
  mutate({
    type: props.type,
    addTagIds: selected ? [] : [tag.id],
    keys: [props.item.key],
    removeTagIds: selected ? [tag.id] : [],
  })
}

function createAndAdd() {
  const name = query.value.trim()
  if (!name) return
  const m = initMutation({ document: createTagGQL }, showActionError)
  m.onDone((result) => {
    const newTag: ITag = result.data?.createTag
    if (!newTag) return
    emitter.emit('refetch_tags', props.type)
    mutate({
      type: props.type,
      addTagIds: [newTag.id],
      keys: [props.item.key],
      removeTagIds: [],
    })
    query.value = ''
  })
  m.mutate({ type: props.type, name })
}
</script>
