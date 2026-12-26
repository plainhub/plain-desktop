<template>
  <li :class="{ active, 'has-actions': hasActions, 'force-actions': forceActions }" @click.prevent="emit('click', $event)">
    <span v-if="$slots.start" class="start">
      <slot name="start" />
    </span>

    <button type="button" class="body" :aria-current="active ? 'true' : undefined">
      <span class="title" :title="title">
        <slot name="title">{{ title }}</slot>
      </span>
      <span v-if="hasSubtitle" class="subtitle" :title="subtitle">
        <slot name="subtitle">{{ subtitle }}</slot>
      </span>
    </button>

    <span v-if="$slots.end" class="end">
      <slot name="end" />
    </span>
    <span v-if="hasActions" class="actions">
      <slot name="actions" />
    </span>
  </li>
</template>

<script setup lang="ts">
import { computed, useSlots } from 'vue'

const props = withDefaults(
  defineProps<{
    title: string
    subtitle?: string
    active?: boolean
    forceActions?: boolean
  }>(),
  {
    active: false,
    subtitle: '',
    forceActions: false,
  },
)

const emit = defineEmits<{
  (e: 'click', event: MouseEvent): void
}>()

const slots = useSlots()
const hasSubtitle = computed(() => !!slots.subtitle || !!props.subtitle)
const hasActions = computed(() => !!slots.actions)
</script>

<style lang="scss" scoped>
.body {
  background: none;
  border: 0;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: inherit;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.start {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
}

.end {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: 4px;
}

.actions {
  display: none;
  align-items: center;
  flex-shrink: 0;
  gap: 4px;
}

li.has-actions:hover,
li.has-actions:focus-within,
li.force-actions {
  .end {
    display: none;
  }
  .actions {
    display: inline-flex;
  }
}

.subtitle {
  font-size: 0.75rem;
  opacity: 0.78;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 4px;
}
</style>
