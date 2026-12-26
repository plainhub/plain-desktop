<template>
  <MediaItemActions :item="item" :grouped="!!removeTrack">
    <template #extra>
      <v-icon-button :aria-label="$t(queued ? 'remove_from_playlist' : 'add_to_playlist')"
        v-tooltip="$t(queued ? 'remove_from_playlist' : 'add_to_playlist')" class="sm"
        :disabled="animating" @click.stop.prevent="emit('toggleQueue', $event)">
        <i-material-symbols:playlist-remove v-if="queued" class="playlist-remove-icon" :class="{ rotating: animating }" />
        <i-material-symbols:playlist-add v-else class="playlist-add-icon" :class="{ rotating: animating }" />
      </v-icon-button>
      <AudioPlaylistRemoveButton v-if="removeTrack" class="sm" :ids="[item.id]" />
    </template>
    <v-circular-progress v-if="playLoading" indeterminate class="sm" />
    <v-icon-button :aria-label="$t('pause')" v-else-if="playing" v-tooltip="$t('pause')" class="sm" @click.stop="pause()">
      <i-material-symbols:pause-circle-outline-rounded />
    </v-icon-button>
  </MediaItemActions>
</template>

<script setup lang="ts">
import { inject } from 'vue'
import type { IAudio } from '@/lib/interfaces'
import MediaItemActions from '@/components/media/MediaItemActions.vue'
import AudioPlaylistRemoveButton from './AudioPlaylistRemoveButton.vue'
import { removePlaylistTracksKey } from './hooks/audio-library'

defineProps<{
  item: IAudio
  animating: boolean
  queued: boolean
  playLoading: boolean
  playing: boolean
  pause: () => void
}>()
const emit = defineEmits<{ toggleQueue: [event: MouseEvent] }>()
const removeTrack = inject(removePlaylistTracksKey, undefined)
</script>
