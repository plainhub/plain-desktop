<template>
  <div ref="containerRef" class="v-dropdown-container" :class="{ 'is-block': fullWidth }">
    <div ref="triggerRef" class="v-dropdown-trigger" @click.prevent.stop="toggle">
      <slot name="trigger" />
    </div>
    <teleport to="body" :disabled="nested">
      <div
        v-if="modelValue"
        ref="menuRef"
        class="v-dropdown-portal dropdown-menu is-open"
        :class="{ borderless }"
        :style="style ?? { maxHeight: `${maxHeight}px` }"
      >
        <slot />
      </div>
    </teleport>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch, watchPostEffect } from 'vue'
import type { CSSProperties, PropType } from 'vue'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  borderless: { type: Boolean, default: false },
  maxHeight: { type: Number, default: 400 },
  // Make the container block-level (full parent width)
  fullWidth: { type: Boolean, default: false },
  alignLeft: Boolean,
  nested: Boolean,
  anchorRect: Function as PropType<() => Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width'>>,
  matchTriggerWidth: { type: Boolean, default: false },
})

const emit = defineEmits(['update:modelValue', 'opened'])

const EDGE_MARGIN = 16 // minimum clearance from viewport edges
const TRIGGER_GAP = 8  // gap between trigger element and menu
const containerRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const style = ref<CSSProperties>()

defineExpose({ trigger: triggerRef })

function computePosition(anchor: HTMLElement, menu: HTMLElement) {
  const trigger = props.anchorRect?.() ?? anchor.getBoundingClientRect()
  const { innerWidth, innerHeight } = window
  const width = props.matchTriggerWidth
    ? Math.min(trigger.width, innerWidth - 2 * EDGE_MARGIN)
    : menu.getBoundingClientRect().width
  const spaceBelow = innerHeight - trigger.bottom - TRIGGER_GAP - EDGE_MARGIN
  const spaceAbove = trigger.top - TRIGGER_GAP - EDGE_MARGIN
  const menuHeight = Math.min(menu.scrollHeight + menu.offsetHeight - menu.clientHeight, props.maxHeight)
  const openBelow = spaceBelow >= menuHeight || spaceBelow >= spaceAbove
  const preferredLeft = props.alignLeft ? trigger.left : trigger.right - width
  const left = Math.max(EDGE_MARGIN, Math.min(preferredLeft, innerWidth - width - EDGE_MARGIN))

  style.value = {
    visibility: 'visible',
    left: `${left}px`,
    width: props.matchTriggerWidth ? `${width}px` : undefined,
    maxHeight: `${Math.max(0, Math.min(props.maxHeight, openBelow ? spaceBelow : spaceAbove))}px`,
    ...(openBelow ? { top: `${trigger.bottom + TRIGGER_GAP}px` } : { bottom: `${innerHeight - trigger.top + TRIGGER_GAP}px` }),
  }
}

function toggle() {
  if (!props.modelValue && !props.nested) {
    document.dispatchEvent(new CustomEvent('dropdown-toggle', { detail: { exclude: containerRef.value } }))
  }
  emit('update:modelValue', !props.modelValue)
}

watchPostEffect(() => {
  if (menuRef.value) computePosition(triggerRef.value!, menuRef.value)
})

watch(menuRef, (menu, _, onCleanup) => {
  if (!menu) return
  const capture = { capture: true }
  const container = containerRef.value!
  const trigger = triggerRef.value!
  const position = () => computePosition(trigger, menu)
  const onAnimationEnd = (event: AnimationEvent) => {
    if ((event.target as Element).contains(trigger)) position()
  }
  const onClickOutside = (event: MouseEvent) => {
    const target = event.target as Node
    if (!container.contains(target) && !menu.contains(target)) emit('update:modelValue', false)
  }
  const onDropdownToggle = (event: Event) => {
    if ((event as CustomEvent).detail?.exclude !== container) emit('update:modelValue', false)
  }
  void nextTick(() => { if (menuRef.value === menu) emit('opened') })
  document.addEventListener('click', onClickOutside, capture)
  document.addEventListener('animationend', onAnimationEnd, capture)
  document.addEventListener('dropdown-toggle', onDropdownToggle)
  window.addEventListener('resize', position)
  window.addEventListener('scroll', position, capture)
  onCleanup(() => {
    document.removeEventListener('click', onClickOutside, capture)
    document.removeEventListener('animationend', onAnimationEnd, capture)
    document.removeEventListener('dropdown-toggle', onDropdownToggle)
    window.removeEventListener('resize', position)
    window.removeEventListener('scroll', position, capture)
    style.value = undefined
  })
}, { flush: 'post' })
</script>

<style lang="scss" scoped>
.v-dropdown-container {
  position: relative;
  display: inline-block;

  &:not(.is-block) > .v-dropdown-trigger {
    width: fit-content;
    max-width: 100%;
  }

  &.is-block {
    display: block;
  }
}
</style>

<style lang="scss">
.v-dropdown-portal {
  position: fixed;
  visibility: hidden;
  overflow-y: auto;
  display: none;
  box-sizing: border-box;
  width: max-content;
  max-width: calc(100vw - 32px);
  background-color: var(--md-sys-color-surface-container);
  border-radius: 4px;
  box-shadow: rgba(0, 0, 0, 0.2) 0px 2px 6px 0px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  z-index: 9999;
  white-space: normal;
  overflow-wrap: anywhere;

  &.borderless { border: 0; }

  > :where(button.dropdown-item) {
    border: 0;
    background: transparent;
    color: inherit;
    font-family: inherit;
  }

  .dropdown-item {
    white-space: nowrap;
  }

  &.is-open {
    display: block;
  }

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }

  &::-webkit-scrollbar-thumb {
    background: var(--md-sys-color-outline);
    border-radius: 3px;
  }
}
</style>
