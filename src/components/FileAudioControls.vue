<template>
  <div v-if="player.path.value === path" class="file-audio-controls" @click.stop @pointerdown.stop @keydown.stop>
    <AudioTimeline />
    <v-icon-button class="play-toggle" :aria-label="$t(player.paused.value ? 'play' : 'pause')" :disabled="!player.src.value" @click="player.toggle">
      <i-material-symbols:play-arrow-rounded v-if="player.paused.value" /><i-material-symbols:pause-rounded v-else />
    </v-icon-button>
  </div>
</template>

<script setup lang="ts">
import AudioTimeline from './AudioTimeline.vue'
import { useFileAudio } from '@/hooks/file-audio'
defineProps<{ path: string }>()
const player = useFileAudio()
</script>

<style scoped>
.file-audio-controls {
  display: flex;
  align-items: center;
  grid-column: 1 / -1;
  gap: 8px;
  padding: 8px 16px;
  cursor: default;
}
.play-toggle { background: var(--md-sys-color-primary); color: var(--md-sys-color-on-primary); border-radius: 999px; }
</style>
