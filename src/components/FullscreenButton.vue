<template>
  <v-icon-button v-tooltip="$t(label)" :aria-label="$t(label)">
    <i-material-symbols:fullscreen-exit-rounded v-if="isFullscreen" />
    <i-material-symbols:fullscreen-rounded v-else />
  </v-icon-button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ isFullscreen: boolean }>()
const label = computed(() => props.isFullscreen ? 'exit_fullscreen' : 'fullscreen')
</script>
