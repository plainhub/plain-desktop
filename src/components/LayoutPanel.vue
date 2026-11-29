<template>
  <component :is="as" ref="panel" class="layout-panel">
    <slot :compact="compact" />
  </component>
</template>

<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, provide, ref, useTemplateRef } from 'vue'
import widths from '@/styles/panel-width.module.scss'

defineProps<{ as: 'main' | 'aside' | 'div' }>()
const panel = useTemplateRef<HTMLElement>('panel')
const compact = ref(false)
provide('compactLayout', compact)
const compactWidth = Number.parseFloat(widths.compactWidth)
let observer: ResizeObserver

function observe() {
  observer.observe(panel.value!)
}

onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 0) compact.value = entry.contentRect.width <= compactWidth
  })
  observe()
})
onActivated(observe)
onDeactivated(() => observer.disconnect())
onBeforeUnmount(() => observer.disconnect())
</script>
