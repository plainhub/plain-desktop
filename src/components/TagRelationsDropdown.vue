<template>
  <v-dropdown v-model="visible" @click.stop>
    <template #trigger>
      <v-icon-button :aria-label="$t('add_to_tags')" v-tooltip="$t('add_to_tags')" class="sm">
        <i-material-symbols:label-outline-rounded />
      </v-icon-button>
    </template>
    <TagRelationsPicker v-bind="$props" />
  </v-dropdown>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import TagRelationsPicker from './TagRelationsPicker.vue'
import type { ITag, ITagRelationItem } from '@/lib/interfaces'

defineProps<{ type: string; tags?: ITag[]; item: ITagRelationItem; selected?: ITag[] }>()
const visible = ref(false)
</script>
