<template>
  <section v-if="kind === 'grid'" class="media-item">
    <slot name="image" />
    <slot name="metadata" />
  </section>
  <section
    v-else-if="!compact" :class="[kind + '-item', 'selectable-card', { selected, selecting }]"
    @click.stop="emit('click', $event)" @mouseenter.stop="emit('mouseenter', $event)">
    <div v-if="showSelection" class="start">
      <v-checkbox class="checkbox" touch-target="wrapper" :label="checkboxLabel" :labelled-by="checkboxLabel ? undefined : checkboxTitleId" :disabled="!item" :checked="checked" @click.stop="emit('checkboxClick', $event)" />
      <field-id v-if="item && index !== undefined" :id="index + 1" class="number" :raw="item" />
    </div>
    <slot name="image" />
    <div class="title" :id="checkboxTitleId"><slot name="title">{{ title }}</slot></div>
    <slot name="path" />
    <div class="subtitle" :class="{ nowrap: !!$slots.path }"><slot name="metadata" /><slot name="links" /></div>
    <slot name="actions" />
    <slot name="footer" />
    <div v-if="$slots.time" class="time"><slot name="time" /></div>
  </section>
  <ListItemPhone
    v-else :class="{ 'file-row': kind === 'file' }"
    :show-checkbox="showSelection" :checkbox-label="checkboxLabel" :checkbox-disabled="!item"
    :is-selected="selected" :is-selecting="selecting" :checkbox-checked="checked"
    @click="emit('click', $event)" @mouseenter.stop="emit('mouseenter', $event)" @checkbox-click="emit('checkboxClick', $event)">
    <template #image><slot name="image" /></template>
    <template #title><slot name="title">{{ title }}</slot></template>
    <template #subtitle>
      <slot v-if="kind === 'file'" name="metadata" />
      <div v-else class="subtitle"><slot name="metadata" /></div>
      <div v-if="$slots.links" class="subtitle"><slot name="links" /></div>
      <div v-if="$slots.time" class="subtitle"><slot name="time" /></div>
    </template>
    <template #footer><slot name="footer" /></template>
    <template #actions><slot name="actions" /></template>
  </ListItemPhone>
</template>

<script setup lang="ts">
import { useId } from 'vue'

const checkboxTitleId = useId()
withDefaults(defineProps<{
  kind?: 'grid' | 'file' | 'media' | 'doc'
  item?: object
  title?: string
  checkboxLabel?: string
  showSelection?: boolean
  index?: number
  compact?: boolean
  selected?: boolean
  selecting?: boolean
  checked?: boolean
}>(), { kind: 'media', showSelection: true })
const emit = defineEmits<{
  click: [event: MouseEvent]
  mouseenter: [event: MouseEvent]
  checkboxClick: [event: MouseEvent]
}>()
</script>

<style scoped>
.list-item-phone.file-row {
  margin-block-end: 8px;
}
</style>
