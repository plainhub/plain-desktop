<template>
  <div class="timeline">
    <input
      type="range" min="0" :max="player.duration.value" step="any" :value="dragPosition ?? player.position.value"
      :disabled="!player.duration.value" :aria-label="$t('duration')" :aria-valuetext="formatSeconds(dragPosition ?? player.position.value)"
      @input="dragPosition = ($event.target as HTMLInputElement).valueAsNumber"
      @change="player.seek(($event.target as HTMLInputElement).valueAsNumber); dragPosition = null" @pointercancel="dragPosition = null" />
    <div class="times"><span>{{ formatSeconds(dragPosition ?? player.position.value) }}</span><span>{{ formatSeconds(player.duration.value) }}</span></div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useFileAudio } from '@/hooks/file-audio'
import { formatSeconds } from '@/lib/format'

const player = useFileAudio()
const dragPosition = ref<number | null>(null)
</script>

<style scoped>
.timeline { flex: 1; min-width: 0; }
.timeline input { width: 100%; margin: 0; accent-color: var(--md-sys-color-primary); }
.times { display: flex; justify-content: space-between; font-size: .75rem; font-variant-numeric: tabular-nums; }
</style>
