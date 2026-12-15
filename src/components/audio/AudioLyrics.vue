<template>
  <div ref="panel" class="lyrics">
    <template v-if="lines.length">
      <template v-for="(line, i) in lines" :key="i">
        <div v-if="line.time === null" class="line">{{ line.text }}</div>
        <button v-else class="line" :aria-current="i === index" @click="player.seek(line.time)">{{ line.text }}</button>
      </template>
    </template>
    <div v-else class="empty">
      {{ status === 'load_failed' ? $t('load_failed', { name: $t('lyrics') }) : $t(status) }}
      <v-text-button v-if="status !== 'loading'" @click="$emit('back')">{{ $t('playlist') }}</v-text-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watchPostEffect } from 'vue'
import { useFileAudio } from '@/hooks/file-audio'
import type { useAudioLyrics } from '@/hooks/audio-lyrics'

const props = defineProps<{ lyrics: ReturnType<typeof useAudioLyrics> }>()
defineEmits<{ back: [] }>()
const { lines, index, status } = props.lyrics
const player = useFileAudio()
const panel = ref<HTMLElement>()
watchPostEffect(() => {
  const container = panel.value
  if (!container || !lines.value.length) return
  const line = container.children[index.value] as HTMLElement | undefined
  container.scrollTop = line ? line.offsetTop - (container.clientHeight - line.offsetHeight) / 2 : 0
})
</script>

<style scoped>
.lyrics {
  position: relative;
  overflow-y: auto;
  text-align: center;
  color: var(--md-sys-color-on-surface-variant);
}
.line {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: 8px 16px;
  box-sizing: border-box;
  overflow-wrap: anywhere;
  background: none;
  border: none;
  color: inherit;
  font: inherit;
}
button.line { cursor: pointer; }
button.line:hover { background: var(--md-sys-color-surface-container); }
.line[aria-current=true] {
  color: var(--md-sys-color-primary);
  font-size: 1.125rem;
  font-weight: 600;
}
.empty { display: grid; justify-items: center; gap: 8px; padding: 32px 16px; }
</style>
