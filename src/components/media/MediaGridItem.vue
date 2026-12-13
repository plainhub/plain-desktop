<template>
  <section
    class="media-item"
    :role="selectable ? undefined : 'button'"
    :tabindex="selectable ? undefined : 0"
    :class="{ selected, selecting: shiftPreview !== null }"
    @click.stop="selectable ? $emit('item-click', $event) : $emit('view')"
    @mouseenter.stop="$emit('item-mouse-enter', $event)"
    @keydown.enter.self="!selectable && $emit('view')"
    @keydown.space.self.prevent="!selectable && $emit('view')"
  >
    <slot name="thumbnail" />
    <v-icon-button v-if="selectable" class="btn-checkbox" @click.stop="$emit('toggle-select', $event)">
      <v-check-circle :checked="shiftPreview ?? selected" />
    </v-icon-button>
    <v-icon-button v-if="selectionMode" v-tooltip="$t('open')" class="btn-zoom sm" @click.stop="$emit('view')">
      <i-material-symbols:zoom-in-rounded />
    </v-icon-button>
    <div v-if="item?.tags.length || $slots['info-right']" class="info" :class="{ 'has-tags': !!item?.tags.length }">
      <item-tags v-if="item" :tags="item.tags" :type="dataType" />
      <span v-if="$slots['info-right']" class="right"><slot name="info-right" /></span>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { DataType } from '@/lib/data'
import type { ITag } from '@/lib/interfaces'

withDefaults(defineProps<{
  item?: { id: string; tags: ITag[] }
  selectionMode?: boolean
  selected?: boolean
  shiftPreview?: boolean | null
  dataType: DataType
  selectable?: boolean
}>(), { item: undefined, selectable: true, shiftPreview: null })

defineEmits<{
  (e: 'item-click', event: MouseEvent): void
  (e: 'item-mouse-enter', event: MouseEvent): void
  (e: 'toggle-select', event: MouseEvent): void
  (e: 'view'): void
}>()
</script>
