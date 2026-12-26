<template>
  <div class="actions" :class="{ 'is-confirming': confirming }">
    <template v-if="filter.trash">
      <v-icon-button :aria-label="$t('delete')" :id="deleteAnchor" v-tooltip="$t('delete')" class="sm" @click.stop="confirming = true">
        <i-material-symbols:delete-forever-outline-rounded />
      </v-icon-button>
      <v-icon-button :aria-label="$t('restore')" v-tooltip="$t('restore')" class="sm" :loading="restoreLoading(query)" @click.stop="restore(dataType, query)">
        <i-material-symbols:restore-from-trash-outline-rounded />
      </v-icon-button>
    </template>
    <v-icon-button :aria-label="$t('move_to_trash')" v-else-if="!grouped" v-tooltip="$t('move_to_trash')" class="sm" :loading="trashLoading(query)" @click.stop="trash(dataType, query)">
      <i-material-symbols:delete-outline-rounded />
    </v-icon-button>
    <DownloadButton v-if="!grouped || filter.trash" small @download="downloadMediaFile(item)" />
    <TagRelationsDropdown v-if="!filter.trash && !grouped" :type="dataType" :tags="tags" :item="{ key: item.id }" :selected="item.tags" />
    <slot v-if="!filter.trash" name="extra" />
    <DownloadButton v-if="grouped && !filter.trash" small @download="downloadMediaFile(item)" @close="showTags = false">
      <template #trigger>
        <v-icon-button class="sm" :aria-label="$t('actions')" :loading="trashLoading(query)"><i-material-symbols:more-horiz /></v-icon-button>
      </template>
      <template #actions="{ close }">
        <button class="dropdown-item" @click.stop="showTags = true">{{ $t('add_to_tags') }}</button>
        <button class="dropdown-item" @click.stop="close(); trash(dataType, query)">{{ $t('move_to_trash') }}</button>
      </template>
      <template v-if="showTags" #panel>
        <TagRelationsPicker :type="dataType" :tags="tags" :item="{ key: item.id }" :selected="item.tags" />
      </template>
    </DownloadButton>
    <slot />
    <delete-confirm-popup v-if="confirming" v-model="confirming" :anchor="deleteAnchor" :name="item.title" @confirm="onConfirmDelete" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, useId } from 'vue'
import { mediaActionsKey, mediaCatalogKey, type MediaItem } from '@/hooks/media-item'
import type { IAudio } from '@/lib/interfaces'

const props = defineProps<{ item: MediaItem | IAudio; grouped?: boolean }>()
const showTags = ref(false)
const { dataType, tags } = inject(mediaCatalogKey)!
const { filter, actions, deleteItem, downloadMediaFile } = inject(mediaActionsKey)!
const { trash, restore, trashLoading, restoreLoading } = actions
const query = computed(() => `ids:${props.item.id}`)
const deleteAnchor = useId()
const confirming = ref(false)

function onConfirmDelete() {
  deleteItem(dataType, props.item)
  confirming.value = false
}
</script>
