<template>
  <section
    v-if="!compact" class="media-item selectable-card" :class="{ selected, selecting }"
    @click.stop="emit('click', $event)" @mouseenter.stop="emit('mouseenter', $event)">
    <div class="start">
      <v-checkbox class="checkbox" touch-target="wrapper" :checked="checked" @click.stop="emit('checkboxClick', $event)" />
      <field-id :id="index + 1" class="number" :raw="item" />
    </div>
    <slot name="image" />
    <div class="title">{{ title }}</div>
    <div class="subtitle"><slot name="metadata" /><slot name="links" /></div>
    <slot name="actions" />
    <div v-if="$slots.time" class="time"><slot name="time" /></div>
  </section>
  <ListItemPhone
    v-else :is-selected="selected" :is-selecting="selecting" :checkbox-checked="checked"
    @click="emit('click', $event)" @mouseenter.stop="emit('mouseenter', $event)" @checkbox-click="emit('checkboxClick', $event)">
    <template #image><slot name="image" /></template>
    <template #title>{{ title }}</template>
    <template #subtitle>
      <div class="subtitle"><slot name="metadata" /></div>
      <div v-if="$slots.links" class="subtitle"><slot name="links" /></div>
      <div v-if="$slots.time" class="subtitle"><slot name="time" /></div>
    </template>
    <template #actions><slot name="actions" /></template>
  </ListItemPhone>
</template>

<script setup lang="ts">
import type { IMedia } from '@/lib/interfaces'

defineProps<{
  item: IMedia
  title: string
  index: number
  compact: boolean
  selected: boolean
  selecting: boolean
  checked: boolean
}>()
const emit = defineEmits<{
  click: [event: MouseEvent]
  mouseenter: [event: MouseEvent]
  checkboxClick: [event: MouseEvent]
}>()
</script>
