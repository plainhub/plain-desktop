<template>
  <Teleport to="body" :disabled="nested || side">
    <div
      v-if="modelValue"
      ref="menuRef"
      class="is-open"
      :class="[external ? 'v-dropdown-menu' : 'v-dropdown-portal dropdown-menu', { side }]"
      :style="style"
      @keydown.esc.stop.prevent="emit('update:modelValue', false)"
      @click="external && $event.stopPropagation()"
    >
      <slot />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, watchPostEffect, type CSSProperties } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: boolean
  anchor: string | HTMLElement | null
  anchorRect?: () => Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width'>
  alignLeft?: boolean
  matchTriggerWidth?: boolean
  maxHeight?: number
  nested?: boolean
  side?: boolean
}>(), { maxHeight: 400 })
const emit = defineEmits(['update:modelValue', 'opened'])
const external = computed(() => typeof props.anchor === 'string')
const menuRef = ref<HTMLElement | null>(null)
const style = ref<CSSProperties>()
const gap = 8
const capture = { capture: true }

function anchorElement() {
  return typeof props.anchor === 'string' ? document.getElementById(props.anchor) : props.anchor
}

function positionMenu() {
  const menu = menuRef.value
  if (!menu) { style.value = undefined; return }
  const anchor = anchorElement()
  if (!anchor) return
  const rect = props.anchorRect?.() ?? anchor.getBoundingClientRect()
  const { innerWidth, innerHeight } = window
  const margin = external.value ? 8 : 16
  const width = props.matchTriggerWidth ? Math.min(rect.width, innerWidth - 2 * margin) : menu.getBoundingClientRect().width
  const height = menu.offsetHeight
  let left = props.alignLeft || external.value ? rect.left : rect.right - width
  const position: CSSProperties = { visibility: 'visible' }
  if (props.matchTriggerWidth) position.width = width + 'px'

  if (props.side) {
    left = rect.right + 4
    if (left + width > innerWidth - margin && rect.left >= width + 4 + margin) left = rect.left - width - 4
    const top = rect.top + height <= innerHeight - margin ? rect.top : rect.bottom - height
    position.top = Math.max(margin, Math.min(top, innerHeight - height - margin)) + 'px'
  } else if (external.value) {
    if (left + width > innerWidth) left = rect.right - width
    const top = rect.bottom + gap + height <= innerHeight ? rect.bottom + gap : rect.top - height - gap
    position.top = Math.max(margin, top) + 'px'
  } else {
    const below = innerHeight - rect.bottom - gap - margin
    const above = rect.top - gap - margin
    const contentHeight = menu.scrollHeight + height - menu.clientHeight
    const openBelow = below >= Math.min(contentHeight, props.maxHeight) || below >= above
    if (openBelow) position.top = rect.bottom + gap + 'px'
    else position.bottom = innerHeight - rect.top + gap + 'px'
    position.maxHeight = Math.max(0, Math.min(props.maxHeight, openBelow ? below : above)) + 'px'
  }
  position.left = Math.max(margin, Math.min(left, innerWidth - width - margin)) + 'px'
  style.value = position
}

watchPostEffect(positionMenu)
watch([menuRef, () => props.anchor], ([menu], _, onCleanup) => {
  if (!menu || !anchorElement()) return
  const onClickOutside = (event: MouseEvent) => {
    const target = event.target as Node
    if (!menu.contains(target) && !anchorElement()?.contains(target)) emit('update:modelValue', false)
  }
  const onDropdownToggle = (event: Event) => {
    if ((event as CustomEvent).detail?.exclude !== anchorElement()) emit('update:modelValue', false)
  }
  const onAnimationEnd = (event: AnimationEvent) => {
    if ((event.target as Element).contains(anchorElement())) positionMenu()
  }
  const trigger = document.activeElement
  const fromButton = trigger?.tagName === 'BUTTON' && anchorElement()?.contains(trigger)
  void nextTick(() => {
    if (menuRef.value !== menu) return
    emit('opened')
    if (fromButton && document.activeElement === trigger) {
      menu.querySelector<HTMLButtonElement>('button.dropdown-item:not(:disabled)')?.focus()
    }
  })
  document.addEventListener('click', onClickOutside, capture)
  document.addEventListener('dropdown-toggle', onDropdownToggle)
  document.addEventListener('animationend', onAnimationEnd)
  window.addEventListener('resize', positionMenu)
  window.addEventListener('scroll', positionMenu, capture)
  onCleanup(() => {
    if (fromButton && trigger instanceof HTMLElement && document.activeElement === document.body) trigger.focus({ preventScroll: true })
    document.removeEventListener('click', onClickOutside, capture)
    document.removeEventListener('dropdown-toggle', onDropdownToggle)
    document.removeEventListener('animationend', onAnimationEnd)
    window.removeEventListener('resize', positionMenu)
    window.removeEventListener('scroll', positionMenu, capture)
  })
}, { flush: 'post' })
</script>

<style lang="scss">
.v-dropdown-menu, .v-dropdown-portal {
  position: fixed;
  visibility: hidden;
  overflow-y: auto;
  box-sizing: border-box;
  width: max-content;
  border-radius: var(--pl-shape-l);

  &::-webkit-scrollbar { width: 6px; }
  &::-webkit-scrollbar-track { background: transparent; }
  &::-webkit-scrollbar-thumb {
    background: var(--md-sys-color-outline);
    border-radius: 3px;
  }
}

.v-dropdown-menu {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14), 0 8px 24px rgba(0, 0, 0, 0.08);
  z-index: 1000;
  white-space: nowrap;
  min-width: min(120px, 100vw - 16px);
  max-width: min(300px, 100vw - 16px);
  max-height: calc(100vh - 16px);

  &.side {
    width: 240px;
    max-height: min(320px, 100vh - 16px);
    padding: 4px 0;
    z-index: 10000;
  }

  :where(html:not(.tauri)) & {
    scrollbar-width: thin;
    scrollbar-color: var(--md-sys-color-outline) transparent;
  }
}

.v-dropdown-portal {
  max-width: calc(100vw - 32px);
  box-shadow: rgba(0, 0, 0, 0.2) 0px 2px 6px 0px;
  z-index: 9999;
  white-space: normal;
  overflow-wrap: anywhere;

  .dropdown-item {
    white-space: nowrap;
  }
}
</style>
