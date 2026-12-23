<template>
  <article class="item clipboard-item">
    <div class="quick-item-main">
      <div v-tooltip="$t('clipboard_drag_hint')" class="row1" draggable="true" @dragstart="startDrag">
        <span class="clip-time" v-tooltip="formatDateTimeFull(createdAt)">
          <RawDataPopup :data="item">
            <template #trigger="{ open, close }">
              <button type="button" class="clip-time-button" aria-haspopup="dialog" :aria-expanded="open" @keydown.esc.stop="close">
                <time :datetime="createdAt">{{ formatTimeAgo(createdAt) }}</time>
              </button>
            </template>
            <time class="clip-time-button" :datetime="createdAt">{{ formatTimeAgo(createdAt) }}</time>
          </RawDataPopup>
        </span>
        <v-copy-button v-tooltip="$t('copy')" class="btn-icon copy" :text="item.text">
          <template #icon>
            <i-material-symbols:content-copy-outline-rounded />
          </template>
        </v-copy-button>
        <button v-tooltip="$t('delete')" type="button" class="btn-icon del" :aria-label="$t('delete')" @click.stop="$emit('delete', item)">
          <i-material-symbols:close-rounded />
        </button>
      </div>
      <div class="clip-text" :class="{ sensitive: item.sensitive, collapsed: isLong && !expanded }">{{ item.text }}</div>
      <a v-if="isLong" href="#" class="show-more" @click.prevent="expanded = !expanded">
        {{ $t(expanded ? 'show_less' : 'show_more') }}
      </a>
    </div>
  </article>
</template>

<script setup lang="ts">
import RawDataPopup from '@/components/RawDataPopup.vue'
import '@/styles/quick-list.scss'
import { computed, ref } from 'vue'
import { formatDateTimeFull, formatTimeAgo } from '@/lib/format'
import type { IClipboardItem } from '@/lib/interfaces'

const props = defineProps<{ item: IClipboardItem }>()

defineEmits<{
  delete: [item: IClipboardItem]
}>()

const LONG_TEXT_CHARS = 250

const expanded = ref(false)

const isLong = computed(() => (props.item.text?.length ?? 0) > LONG_TEXT_CHARS)

function startDrag(event: DragEvent) {
  if (!event.dataTransfer) return
  event.dataTransfer.setData('text/plain', props.item.text)
  event.dataTransfer.effectAllowed = 'copy'
  const card = (event.currentTarget as HTMLElement).closest<HTMLElement>('.clipboard-item')!
  const { left, top } = card.getBoundingClientRect()
  event.dataTransfer.setDragImage(card, event.clientX - left, event.clientY - top)
}

const createdAt = computed(() => {
  const v = props.item.createdAt
  return /^\d+$/.test(v ?? '') ? new Date(Number(v)).toISOString() : v
})
</script>

<style lang="scss" scoped>
.item.clipboard-item {
  .row1 {
    cursor: grab;

    &:active {
      cursor: grabbing;
    }
  }

  .clip-time {
    margin-inline-end: auto;
  }

  .clip-time-button {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 0.75rem;
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
  }

  .copy,
  .del {
    width: 28px;
    height: 28px;
    flex: 0 0 28px;
    opacity: 0;
    pointer-events: none;
  }

  &:is(:hover, :focus-within) :is(.copy, .del) {
    opacity: 1;
    pointer-events: auto;
  }

  :is(.copy, .del):focus-visible {
    outline: 2px solid var(--md-sys-color-primary);
  }

  .clip-text {
    font-size: 0.8rem;
    color: var(--md-sys-color-on-surface-variant);
    white-space: pre-wrap;
    cursor: text;
    user-select: text;

    &.collapsed {
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    &.sensitive {
      -webkit-line-clamp: 1;
      filter: blur(4px);
    }
  }

  .show-more {
    align-self: flex-start;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--md-sys-color-primary);
    text-decoration: none;

    &:hover {
      text-decoration: underline;
    }
  }

  @media (hover: none) {
    .copy,
    .del {
      opacity: 1;
      pointer-events: auto;
    }
  }
}
</style>
