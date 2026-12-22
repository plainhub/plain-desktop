<template>
  <div ref="strip" class="thumbnails" @scroll="updateWindow" @wheel.stop>
    <div class="track" :style="{ width: sources.length * step + 'px' }">
      <button
        v-for="{ source, offset } in visible"
        :key="offset"
        type="button"
        :aria-label="source.name"
        :aria-current="offset === index"
        :style="{ left: offset * step + 'px' }"
        @click="offset !== index && $emit('select', offset)"
      >
        <MediaThumbnail :src="previewThumbnail(source, store.urlTokenKey)" :thumb-hash="source.data?.thumbHash" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, useTemplateRef } from 'vue'
import { useTempStore } from '@/stores/temp'
import { previewThumbnail } from './utils/thumbnail'
import type { ISource } from './types'

const props = defineProps<{ sources: ISource[]; index: number; ready: boolean }>()
defineEmits<{ select: [index: number] }>()
const step = 48
const store = useTempStore()
const strip = useTemplateRef('strip')
const start = ref(0)
const count = ref(0)
const started = ref(false)
watch(() => props.ready, ready => { if (ready) started.value = true }, { immediate: true })
const visible = computed(() => !started.value ? [] : props.sources.slice(start.value, start.value + count.value + 1)
  .map((source, i) => ({ source, offset: start.value + i })))

function updateWindow() {
  const el = strip.value
  if (!el) return
  start.value = Math.max(0, Math.floor(el.scrollLeft / step))
  count.value = Math.ceil(el.clientWidth / step)
}

function scrollToCurrent() {
  const el = strip.value
  if (!el?.clientWidth) return
  el.scrollLeft = (props.index + 0.5) * step - el.clientWidth / 2
  updateWindow()
}

watch(strip, (el, _, onCleanup) => {
  if (!el) return
  const observer = new ResizeObserver(scrollToCurrent)
  observer.observe(el)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

watch([strip, () => props.index, () => props.sources.length], scrollToCurrent, { flush: 'post' })
</script>

<style scoped>
.thumbnails {
  --step: v-bind("step + 'px'");
  margin-inline: 24px;
  overflow-x: auto;
  scrollbar-width: none;
  direction: ltr;
  margin-block: 8px;
}

.track {
  margin: auto;
  position: relative;
  height: var(--step);
}

button {
  position: absolute;
  width: var(--step);
  height: 100%;
  border: 0;
  padding: 4px;
  background: transparent;
  border-radius: 12px;
  cursor: pointer;
}

button[aria-current=true] {
  background: var(--md-sys-color-primary);
}

.media-thumbnail {
  width: 100%;
  height: 100%;
  border-radius: 8px;
}
</style>
