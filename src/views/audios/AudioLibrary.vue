<template>
  <div class="top-app-bar">
    <v-icon-button v-if="item" :aria-label="$t('back')" @click="open(library)"><i-material-symbols:arrow-back-rounded /></v-icon-button>
    <div class="title"><span class="audio-collection-name">{{ detail?.name || $t(item ? 'audio_playlists' : 'audio_discover') }}</span></div>
    <div v-if="overview?.audioArtists.length" class="actions">
      <v-icon-button :aria-label="$t('audio_previous_artists')" @click="scrollArtists(-1)"><i-material-symbols:chevron-left-rounded /></v-icon-button>
      <v-icon-button :aria-label="$t('audio_next_artists')" @click="scrollArtists(1)"><i-material-symbols:chevron-right-rounded /></v-icon-button>
    </div>
    <div v-else-if="detail" class="actions">
      <v-text-button v-if="detail.ids" @click="editing = true"><i-material-symbols:add-rounded />{{ $t('audio_add_tracks') }}</v-text-button>
      <template v-if="detail.query">
        <v-filled-button :disabled="playing" @click="playGroup(library, item)"><i-material-symbols:play-arrow-rounded />{{ $t('play_all') }}</v-filled-button>
        <v-text-button :disabled="playing" @click="playGroup(library, item, true)"><i-material-symbols:shuffle-outline-rounded />{{ $t('audio_shuffle') }}</v-text-button>
      </template>
      <AudioPlaylistMenu
        v-if="detail.ids" :playlist-id="item" :name="detail.name" @changed="refresh"
        @deleted="router.replace({ path: '/audios', query: { library: 'playlists' } })" />
    </div>
  </div>
  <AudiosView v-if="detail?.query" :key="detail.query" :collection-query="detail.query" />
  <div v-else class="scroll-content">
    <template v-if="overview">
      <div v-if="overview.audioArtists.length" ref="strip" class="strip" :aria-label="$t('audio_artists')">
        <button
          v-for="artist in overview.audioArtists" :key="artist.name" class="artist audio-collection-name"
          :aria-label="artist.name" @click="open('artists', artist.name)">
          <span class="avatar image-container">
            <AudioCover :source="artist.samplePath">
              <!-- Material Icons (round), material-design-icons 4.0.0 android/social/person -->
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12,12c2.21,0 4,-1.79 4,-4s-1.79,-4 -4,-4 -4,1.79 -4,4 1.79,4 4,4zM12,14c-2.67,0 -8,1.34 -8,4v1c0,0.55 0.45,1 1,1h14c0.55,0 1,-0.45 1,-1v-1c0,-2.66 -5.33,-4 -8,-4z" />
              </svg>
            </AudioCover>
          </span>
          {{ artist.name }}
        </button>
      </div>
      <div class="library-tabs">
        <v-filter-chip :label="$t('audio_recent')" :selected="!playlists" :aria-pressed="!playlists" @click="playlists = false" />
        <v-filter-chip :label="$t('audio_playlists')" :selected="playlists" :aria-pressed="playlists" @click="playlists = true" />
        <v-filled-button v-if="playlists" @click="editing = true"><i-material-symbols:add-rounded />{{ $t('audio_new_playlist') }}</v-filled-button>
        <v-filled-button v-else :disabled="playing || !recent.length" @click="playRecent(recent.map(track => track.id))">
          <i-material-symbols:play-arrow-rounded />{{ $t('play_all') }}
        </v-filled-button>
      </div>
    </template>
    <ul v-if="overview && (playlists ? overview.audioPlaylists.length : recent.length)" class="collections">
      <template v-if="playlists">
        <AudioCollectionItem
          v-for="entry in overview.audioPlaylists" :key="entry.id"
          :path="entry.coverCandidatePaths" :name="entry.name" :subtitle="$t('audio_track_count', entry.itemCount)"
          @open="open('playlists', entry.id)">
          <template #end>
            <button class="btn-icon" :disabled="playing || !entry.itemCount" :aria-label="$t('play') + ' ' + entry.name" @click.stop="playGroup('playlists', entry.id)">
              <i-material-symbols:play-arrow-rounded />
            </button>
          </template>
        </AudioCollectionItem>
      </template>
      <template v-else>
        <AudioCollectionItem
          v-for="track in recent" :key="track.id" :path="track.path" :name="track.title"
          :subtitle="track.artist" :value="formatDurationMs(track.durationMs)" @open="playTrack(track)" />
      </template>
    </ul>
    <NoDataPlaceholder v-else :loading="loading" :placeholder-key="error || (detail || overview ? 'no_data' : '')" :access="temp.app.access" :device-type="temp.app.deviceType" feature="AUDIO" />
  </div>
  <AudioPlaylistModal v-if="editing" :playlist-id="item" :members="detail?.ids" @close="editing = false" @created="open('playlists', $event)" @changed="refresh" />
</template>

<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AudioPlaylistMenu from './AudioPlaylistMenu.vue'
import AudioCover from '@/components/audio/AudioCover.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { usePlayAudio, usePlayAudioCollection } from '@/hooks/audio-player'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { formatDurationMs } from '@/lib/format'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import AudioCollectionItem from './AudioCollectionItem.vue'
import AudiosView from './AudiosView.vue'
import AudioPlaylistModal from './AudioPlaylistModal.vue'
import { collectionQuery, useAudioLibrary, type AudioLibraryKind } from './hooks/audio-library'

const props = defineProps<{ library: AudioLibraryKind; item: string }>()
const router = useRouter()
const main = useMainStore()
const temp = useTempStore()
const { overview, detail, loading, error, refresh } = useAudioLibrary(props.library, props.item)
const { play, playRecent, loading: playing } = usePlayAudioCollection()
const single = usePlayAudio(true)
const playlists = ref(props.library === 'playlists')
const recent = computed(() => overview.value?.mediaPlayHistory.map(row => row.media).filter(track => track.id) ?? [])
const strip = ref<HTMLElement>()
const editing = ref(false)
onDeactivated(() => { editing.value = false })
watch(getGraphqlContextKey, () => { editing.value = false })

function scrollArtists(direction: number) {
  strip.value?.scrollBy({ left: strip.value.clientWidth * direction, behavior: 'smooth' })
}
function open(library: AudioLibraryKind, item?: string) {
  void router.push({ path: '/audios', query: { library, item } })
}
function playTrack(track: typeof recent.value[number]) {
  void single.play({ ...track, mediaId: track.id })
}
function playGroup(kind: AudioLibraryKind, key: string, shuffle = false) {
  void play(collectionQuery(kind, key), main.audioSortBy, shuffle)
}
</script>

<style scoped>
.strip, .library-tabs { display: flex; align-items: center; }
.strip { margin: 8px 16px; gap: 16px; overflow-x: auto; scroll-snap-type: x proximity; scrollbar-width: none; }
button.artist.audio-collection-name { flex: 0 0 72px; scroll-snap-align: start; padding: 4px; }
.avatar {
  display: grid;
  grid-template: 100% / 100%;
  place-items: center;
  margin: 0 auto 4px;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--md-sys-color-secondary-container);
  color: var(--md-sys-color-on-secondary-container);
}
.avatar svg { width: 55%; height: 55%; }
.library-tabs { gap: 8px; flex-wrap: wrap; padding: 8px 16px; }
.library-tabs :deep(.v-filter-chip) { border: 0; }
.library-tabs > :last-child { margin-inline-start: auto; }
.collections { margin: 0; padding: 0 8px; }
</style>
