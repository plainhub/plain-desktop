<template>
  <div class="actions" :class="{ 'is-confirming': confirming }">
    <template v-if="filter.trash">
      <v-icon-button :id="deleteAnchor" v-tooltip="$t('delete')" class="sm" @click.stop="confirming = true">
        <i-material-symbols:delete-forever-outline-rounded />
      </v-icon-button>
      <v-icon-button v-tooltip="$t('restore')" class="sm" :loading="restoreLoading(query)" @click.stop="restore(dataType, query)">
        <i-material-symbols:restore-from-trash-outline-rounded />
      </v-icon-button>
    </template>
    <v-icon-button v-else v-tooltip="$t('move_to_trash')" class="sm" :loading="trashLoading(query)" @click.stop="trash(dataType, query)">
      <i-material-symbols:delete-outline-rounded />
    </v-icon-button>
    <DownloadButton small @download="downloadMediaFile(item)" />
    <TagRelationsDropdown v-if="!filter.trash" :type="dataType" :tags="tags" :item="{ key: item.id }" :selected="item.tags" />
    <delete-confirm-popup v-model="confirming" :anchor="deleteAnchor" :name="item.title" @confirm="onConfirmDelete" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, useId } from 'vue'
import { mediaActionsKey, mediaCatalogKey, type MediaItem } from '@/hooks/media-item'

const props = defineProps<{ item: MediaItem }>()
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
