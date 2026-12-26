<template>
  <v-dropdown v-model="visible" @click.stop>
    <template #trigger>
      <v-icon-button :aria-label="$t('add_to_tags')" v-tooltip="$t('add_to_tags')">
        <i-material-symbols:label-outline-rounded />
      </v-icon-button>
    </template>
    <div class="tag-picker bulk-tag-picker" @click.stop>
      <div class="tag-picker-search">
        <input
          v-model="search"
          type="text"
          :placeholder="$t('search_or_create')"
          class="search-input"
          @click.stop
          @keydown.stop
        />
      </div>
      <div class="tag-picker-list">
        <div
          v-for="tag in filteredTags"
          :key="tag.id"
          class="tag-picker-item"
          :class="{ 'is-loading': adding || removing || creating }"
          @click.stop="toggleTag(tag)"
        >
          <v-checkbox :label="tag.name" class="tag-checkbox" :checked="getTagState(tag) === 'all'" :indeterminate="getTagState(tag) === 'some'" />
          <span class="tag-name">{{ tag.name }}</span>
          <i-lucide:circle-minus v-if="getTagState(tag) === 'some'" v-tooltip="$t('clear_tags_from_selected')" class="clear-icon" role="button" tabindex="0" :aria-label="$t('clear_tags_from_selected') + ': ' + tag.name" @keydown.enter.stop.prevent="clearTag(tag)" @keydown.space.stop.prevent="clearTag(tag)" @click.stop="clearTag(tag)" />
        </div>
        <div v-if="canCreate" class="tag-picker-item create-item" @click.stop="createAndAdd">
          <i-material-symbols:add class="add-icon" />
          {{ $t('create') }}: "{{ search }}"
        </div>
        <div v-if="filteredTags.length === 0 && !canCreate" class="tag-picker-empty">{{ $t('no_data') }}</div>
      </div>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import '@/styles/tag-picker.scss'
import { showActionError } from '@/hooks/show-action-error'
import { selectionQueryForWrite } from '@/hooks/list'
import toast from '@/components/toaster'
import { computed, ref, type PropType } from 'vue'
import { addToTagsGQL, removeFromTagsGQL, createTagGQL, initMutation } from '@/lib/api/mutation'
import type { ITag } from '@/lib/interfaces'
import emitter from '@/plugins/eventbus'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps({
  type: { type: String, required: true },
  tags: { type: Array as PropType<ITag[]>, default: () => [] },
  items: { type: Array as PropType<{ id: string; tags: { id: string }[] }[]>, default: () => [] },
  selectedIds: { type: Array as PropType<string[]>, default: () => [] },
  realAllChecked: { type: Boolean, default: false },
  q: { type: String, default: '' },
})

const visible = ref(false)
const search = ref('')

function requireSelectionQuery() {
  const query = selectionQueryForWrite(props.realAllChecked, props.q, props.selectedIds)
  if (query === undefined) toast(t('select_first'), 'error')
  return query
}

const selectedItems = computed(() =>
  props.realAllChecked ? props.items : props.items.filter((i) => props.selectedIds.includes(i.id))
)

const filteredTags = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? props.tags.filter((t) => t.name.toLowerCase().includes(q)) : props.tags
})

const canCreate = computed(() => {
  const q = search.value.trim()
  return q.length > 0 && !props.tags.some((t) => t.name.toLowerCase() === q.toLowerCase())
})

function getTagState(tag: ITag): 'all' | 'some' | 'none' {
  const count = selectedItems.value.filter((i) => i.tags.some((t) => t.id === tag.id)).length
  if (count === 0) return 'none'
  if (count === selectedItems.value.length) return 'all'
  return 'some'
}

const { mutate: addToTags, loading: adding, onDone: onAdded } = initMutation({ document: addToTagsGQL }, showActionError)
const { mutate: removeFromTags, loading: removing, onDone: onRemoved } = initMutation({ document: removeFromTagsGQL }, showActionError)
const { mutate: createTag, loading: creating, onDone: onCreated } = initMutation({ document: createTagGQL }, showActionError)

const onDone = () => {
  emitter.emit('items_tags_updated', { type: props.type })
  emitter.emit('refetch_tags', props.type)
}

onAdded(onDone)
onRemoved(onDone)

function toggleTag(tag: ITag) {
  if (adding.value || removing.value) return
  const state = getTagState(tag)
  const q = requireSelectionQuery()
  if (q === undefined) return
  if (state === 'all') {
    removeFromTags({ type: props.type, tagIds: [tag.id], query: q })
  } else {
    addToTags({ type: props.type, tagIds: [tag.id], query: q })
  }
}

function clearTag(tag: ITag) {
  if (adding.value || removing.value) return
  const query = requireSelectionQuery()
  if (query === undefined) return
  removeFromTags({ type: props.type, tagIds: [tag.id], query })
}

function createAndAdd() {
  const name = search.value.trim()
  if (!name || creating.value) return
  const query = requireSelectionQuery()
  if (query === undefined) return
  createTag({ type: props.type, name })
  onCreated((result: any) => {
    const newTag: ITag = result.data?.createTag
    if (!newTag) return
    emitter.emit('refetch_tags', props.type)
    addToTags({ type: props.type, tagIds: [newTag.id], query })
    search.value = ''
  })
}
</script>
