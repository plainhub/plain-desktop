<template>
  <v-icon-button v-if="removeTracks" v-tooltip="$t('audio_remove_track')" :aria-label="$t('audio_remove_track')" :loading="removing" @click.stop="remove">
    <i-lucide:circle-minus />
  </v-icon-button>
</template>

<script setup lang="ts">
import { inject, ref } from 'vue'
import { removePlaylistTracksKey } from './hooks/audio-library'

const props = defineProps<{ ids: string[]; all?: boolean }>()
const removeTracks = inject(removePlaylistTracksKey, undefined)
const removing = ref(false)
async function remove() {
  if (removing.value || !props.ids.length) return
  removing.value = true
  try { await removeTracks?.(props.all ? 'all' : props.ids) }
  finally { removing.value = false }
}
</script>
