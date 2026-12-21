<template>
  <div class="emoji-text-field">
    <v-dropdown :model-value="menuOpen" full-width align-left :anchor-rect="caretRect" @update:model-value="menuOpen = $event">
      <div
        ref="menuRef"
        class="emoji-suggestion-list"
        role="listbox"
        :aria-label="$t('emoji_suggestions')"
      >
        <div
          v-for="(suggestion, index) in suggestions"
          :key="suggestion.shortcode"
          class="dropdown-item"
          :class="{ selected: index === activeIndex }"
          role="option"
          :aria-selected="index === activeIndex"
          @mouseenter="activeIndex = index"
          @mousedown.prevent
          @click="selectSuggestion(suggestion)"
        >
          <span class="emoji-suggestion-character">{{ suggestion.emoji }}</span>
          <span class="emoji-suggestion-shortcode">:{{ suggestion.shortcode }}:</span>
        </div>
      </div>
    </v-dropdown>
    <v-text-field
      ref="fieldRef"
      :model-value="modelValue"
      v-bind="$attrs"
      @input="onInput"
      @click="onClick"
      @focus="emit('focus', $event)"
      @blur="onBlur"
      @keyup.enter="emit('keyup.enter', $event)"
      @paste="emit('paste', $event)"
      @drop="emit('drop', $event)"
      @dragenter="emit('dragenter', $event)"
      @dragleave="emit('dragleave', $event)"
      @keydown="onKeyDown"
      @compositionstart="emit('compositionstart', $event)"
      @compositionend="emit('compositionend', $event)"
    >
      <template v-if="$slots['leading-icon']" #leading-icon>
        <slot name="leading-icon" />
      </template>
      <template v-if="$slots['trailing-icon']" #trailing-icon>
        <slot name="trailing-icon" />
      </template>
      <template v-if="$slots.header" #header>
        <slot name="header" />
      </template>
      <template v-if="$slots.footer" #footer>
        <slot name="footer" />
      </template>
    </v-text-field>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  applyEmojiSuggestion,
  findActiveEmojiShortcode,
  getEmojiSuggestions,
  replaceCompletedEmojiShortcode,
  type ActiveEmojiShortcode,
  type EmojiSuggestion,
} from '@/lib/emoji-shortcodes'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  modelValue?: string
}>(), {
  modelValue: '',
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  input: [event: Event]
  click: [event: MouseEvent]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
  'keyup.enter': [event: KeyboardEvent]
  paste: [event: ClipboardEvent]
  drop: [event: DragEvent]
  dragenter: [event: DragEvent]
  dragleave: [event: DragEvent]
  keydown: [event: KeyboardEvent]
  compositionstart: [event: CompositionEvent]
  compositionend: [event: CompositionEvent]
}>()

interface TextFieldHandle {
  focus: () => void
  blur: () => void
  getInputElement: () => HTMLInputElement | HTMLTextAreaElement | undefined
}

const fieldRef = ref<TextFieldHandle>()
const menuRef = ref<HTMLElement>()
const activeShortcode = ref<ActiveEmojiShortcode | null>(null)
const suggestions = ref<EmojiSuggestion[]>([])
const activeIndex = ref(0)
const currentValue = ref(props.modelValue)

const menuOpen = computed({
  get: () => activeShortcode.value !== null && suggestions.value.length > 0,
  set: (open: boolean) => {
    if (!open) {
      activeShortcode.value = null
      suggestions.value = []
    }
  },
})

watch(() => props.modelValue, (value) => {
  currentValue.value = value
})

function updateSuggestions(value: string, caret: number) {
  activeShortcode.value = findActiveEmojiShortcode(value, caret)
  suggestions.value = activeShortcode.value ? getEmojiSuggestions(activeShortcode.value.query) : []
  activeIndex.value = 0
}

function caretRect() {
  const input = fieldRef.value!.getInputElement()!
  const caret = activeShortcode.value!.end
  const style = getComputedStyle(input)
  // Textarea selections expose character offsets only. Mirror the line wrapping to measure the caret.
  const mirror = document.createElement('div')
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', left: '0', top: '0', boxSizing: 'border-box',
    width: `${input.clientWidth}px`, padding: style.padding, font: style.font, lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing, whiteSpace: style.whiteSpace, overflowWrap: style.overflowWrap,
    wordBreak: style.wordBreak, tabSize: style.tabSize, direction: style.direction, textAlign: style.textAlign,
  })
  const marker = document.createElement('span')
  marker.style.cssText = 'display:inline-block;vertical-align:top'
  mirror.append(input.value.slice(0, caret), marker, input.value.slice(caret))
  document.body.append(mirror)
  const rect = input.getBoundingClientRect()
  const left = rect.left + input.clientLeft + marker.offsetLeft - input.scrollLeft
  const top = rect.top + input.clientTop + marker.offsetTop - input.scrollTop
  mirror.remove()
  return { left, right: left, width: 0, top, bottom: top + parseFloat(style.lineHeight) }
}

function restoreCaret(caret: number) {
  nextTick(() => {
    const element = fieldRef.value?.getInputElement()
    element?.focus()
    element?.setSelectionRange(caret, caret)
  })
}

function onInput(event: Event) {
  const element = event.target as HTMLInputElement | HTMLTextAreaElement
  const caret = element.selectionStart ?? element.value.length
  if ((event as InputEvent).isComposing) {
    currentValue.value = element.value
    emit('update:modelValue', element.value)
    emit('input', event)
    return
  }
  const replacement = replaceCompletedEmojiShortcode(element.value, caret)

  if (replacement) {
    currentValue.value = replacement.value
    element.value = replacement.value
    emit('update:modelValue', replacement.value)
    updateSuggestions(replacement.value, replacement.caret)
    restoreCaret(replacement.caret)
  } else {
    currentValue.value = element.value
    emit('update:modelValue', element.value)
    updateSuggestions(element.value, caret)
  }

  emit('input', event)
}

function onKeyDown(event: KeyboardEvent) {
  if (event.isComposing || !activeShortcode.value || !suggestions.value.length) {
    emit('keydown', event)
    return
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const direction = event.key === 'ArrowDown' ? 1 : -1
    activeIndex.value = (activeIndex.value + direction + suggestions.value.length) % suggestions.value.length
    nextTick(() => menuRef.value?.children[activeIndex.value]?.scrollIntoView({ block: 'nearest' }))
    return
  }

  const hasModifier = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
  if (!hasModifier && (event.key === 'Enter' || event.key === 'Tab')) {
    event.preventDefault()
    selectSuggestion(suggestions.value[activeIndex.value])
    return
  }

  if (event.key === 'Escape') {
    event.preventDefault()
    activeShortcode.value = null
    suggestions.value = []
    return
  }

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
    activeShortcode.value = null
    suggestions.value = []
  }

  emit('keydown', event)
}

function onClick(event: MouseEvent) {
  const element = event.target as HTMLInputElement | HTMLTextAreaElement
  updateSuggestions(currentValue.value, element.selectionStart ?? currentValue.value.length)
  emit('click', event)
}

function selectSuggestion(suggestion: EmojiSuggestion) {
  if (!activeShortcode.value) return

  const replacement = applyEmojiSuggestion(currentValue.value, activeShortcode.value, suggestion)
  currentValue.value = replacement.value
  emit('update:modelValue', replacement.value)
  activeShortcode.value = null
  suggestions.value = []
  restoreCaret(replacement.caret)
}

function onBlur(event: FocusEvent) {
  emit('blur', event)
  window.setTimeout(() => {
    activeShortcode.value = null
    suggestions.value = []
  })
}

defineExpose({
  focus: () => fieldRef.value?.focus(),
  blur: () => fieldRef.value?.blur(),
  getInputElement: () => fieldRef.value?.getInputElement(),
})
</script>

<style scoped lang="scss">
.emoji-text-field {
  position: relative;
  width: 100%;
}
</style>

<style lang="scss">
/* Menu content teleports to <body>, so these styles cannot be scoped.
   Item chrome (padding/hover/selected colors) comes from the global
   .dropdown-item in _base.scss — only emoji-specific bits live here. */
.emoji-suggestion-list {
  display: flex;
  flex-direction: column;
  width: 320px;
  max-width: calc(100vw - 32px);
  max-height: 264px;
  overflow-y: auto;
  padding: 4px;

  .dropdown-item {
    border-radius: 4px;
  }
}

.emoji-suggestion-character {
  width: 24px;
  font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
  font-size: 20px;
  line-height: 1;
  text-align: center;
}

.emoji-suggestion-shortcode {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
