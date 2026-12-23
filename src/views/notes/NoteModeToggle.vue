<template>
  <div class="note-mode-actions">
    <button
      v-tooltip="$t(mode === 'source' ? 'editor_view' : 'markdown_source')"
      class="source-toggle"
      :class="{ 'source-hidden': mode === 'preview' }"
      :disabled="mode === 'preview'"
      :aria-label="$t('markdown_source')"
      :aria-pressed="mode === 'source'"
      type="button"
      @click="$emit('update:mode', mode === 'source' ? 'editor' : 'source')"
    >
      <Code aria-hidden="true" />
    </button>
    <div class="toggle-group" role="group" :aria-label="$t('editor_view')">
      <button
        v-for="item in modes"
        :key="item.mode"
        v-tooltip="$t(item.label)"
        class="toggle-btn"
        :aria-label="$t(item.label)"
        :aria-pressed="item.mode === 'editor' ? mode !== 'preview' : mode === 'preview'"
        type="button"
        @click="selectMode(item.mode)"
      >
        <span :data-label="$t(item.text)">{{ $t(item.text) }}</span>
        <component :is="item.icon" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import Pencil from '~icons/lucide/pencil'
import Code from '~icons/lucide/code'
import Eye from '~icons/lucide/eye'
import type { ViewMode } from '@/hooks/note-edit'

const props = defineProps<{ mode: ViewMode }>()
const lastEditMode = ref<Exclude<ViewMode, 'preview'>>('editor')
const emit = defineEmits<{ (e: 'update:mode', value: ViewMode): void }>()

function selectMode(mode: 'editor' | 'preview') {
  if (mode === 'editor' && props.mode === 'preview') {
    emit('update:mode', lastEditMode.value)
  } else if (mode === 'preview' && props.mode !== 'preview') {
    lastEditMode.value = props.mode
    emit('update:mode', 'preview')
  }
}

const modes = [
  { mode: 'editor', label: 'editor_view', text: 'edit', icon: Pencil },
  { mode: 'preview', label: 'note_reading', text: 'note_reading', icon: Eye },
] as const
</script>

<style scoped lang="scss">
.note-mode-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.source-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--md-sys-color-on-surface);
  width: 36px;
  height: 36px;
  padding: 0;
  cursor: pointer;

  svg {
    width: 20px;
    height: 20px;
  }

  &[aria-pressed='true'] {
    background: var(--md-sys-color-primary-container);
    color: var(--md-sys-color-on-primary-container);
  }

  &.source-hidden {
    visibility: hidden;
  }
}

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
  .note-mode-actions {
    gap: 4px;
  }
  .source-toggle {
    width: 32px;
  }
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
