<template>
  <div class="toggle-group" role="group" :aria-label="$t('editor_view')">
    <button
      v-for="item in modes"
      :key="item.mode"
      v-tooltip="$t(item.label)"
      class="toggle-btn"
      :aria-label="$t(item.label)"
      :aria-pressed="mode === item.mode"
      type="button"
      @click="$emit('update:mode', item.mode)"
    >
      <span :data-label="$t(item.text)">{{ $t(item.text) }}</span>
      <component :is="item.icon" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import Pencil from '~icons/lucide/pencil'
import Code from '~icons/lucide/code'
import Eye from '~icons/lucide/eye'
import type { ViewMode } from '@/hooks/note-edit'

defineProps<{ mode: ViewMode }>()
defineEmits<{ (e: 'update:mode', value: ViewMode): void }>()

const modes = [
  { mode: 'editor', label: 'editor_view', text: 'edit', icon: Pencil },
  { mode: 'source', label: 'markdown_source', text: 'viewer_source', icon: Code },
  { mode: 'preview', label: 'preview', text: 'preview', icon: Eye },
] as const
</script>

<style scoped lang="scss">
.toggle-group {
  display: inline-flex;
  border-radius: 8px;
  padding: 4px;
  background: var(--md-sys-color-surface-container);
}

.toggle-btn {
  border: none;
  background: transparent;
  color: var(--md-sys-color-on-surface);
  padding: 0 8px;
  border-radius: 8px;
  height: 36px;
  min-width: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.875rem;
  cursor: pointer;

  span {
    white-space: nowrap;

    &::after {
      content: attr(data-label);
      display: block;
      height: 0;
      overflow: hidden;
      visibility: hidden;
      font-weight: 600;
    }
  }

  svg {
    display: none;
  }

  &[aria-pressed='true'] {
    background: var(--md-sys-color-primary-container);
    color: var(--md-sys-color-on-primary-container);
    font-weight: 600;
  }
}

@container panel (max-width: 480px) {
  .toggle-btn {
    min-width: 32px;

    span {
      display: none;
    }

    svg {
      display: block;
    }
  }
}
</style>
