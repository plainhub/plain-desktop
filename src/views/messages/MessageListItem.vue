<template>
  <article class="conversation-item selectable-card" :class="{ selected, selecting }">
    <div class="title">
      <v-checkbox class="checkbox" touch-target="wrapper" :checked="checked" @click.stop="$emit('toggle', $event)" />
      <div class="text"><slot name="title" /></div>
      <slot name="time" />
      <slot name="actions" />
    </div>
    <div class="subtitle"><slot /></div>
  </article>
</template>

<script setup lang="ts">
defineProps<{ selected: boolean; selecting: boolean; checked: boolean }>()
defineEmits<{ toggle: [event: MouseEvent] }>()
</script>

<style scoped lang="scss">
.conversation-item {
  margin: 0 16px 8px 16px;
  display: grid;
  box-sizing: border-box;
  border-radius: 8px;
  grid-template-areas:
    'title'
    'subtitle';
  grid-template-columns: 1fr;

  &:hover {
    cursor: pointer;
  }

  .title {
    grid-area: title;
    display: flex;
    align-items: center;

    .checkbox {
      flex-shrink: 0;
      margin-inline-start: 4px;
    }

    .text {
      font-weight: 500;
      flex: 1;
      width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-block: 8px;
      margin-inline-end: 8px;

      :slotted(.count) {
        font-weight: 400;
        color: var(--md-sys-color-on-surface-variant);
        margin-inline-start: 4px;
        font-size: 0.875rem;
      }
    }

    :slotted(.time) {
      flex-shrink: 0;
      font-size: 0.75rem;
      color: var(--md-sys-color-on-surface-variant);
      margin-inline-end: 8px;
    }
  }

  .subtitle {
    font-size: 0.875rem;
    grid-area: subtitle;
    display: flex;
    align-items: center;
    margin-block-end: 8px;
    margin-inline-end: 16px;
    margin-inline-start: 4px;
    color: var(--md-sys-color-on-surface-variant);

    :slotted(.number) {
      min-width: 40px;
      text-align: center;
      flex-shrink: 0;
    }

    :slotted(.text) {
      flex: 1;
      overflow: hidden;
      width: 0;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
}
</style>
