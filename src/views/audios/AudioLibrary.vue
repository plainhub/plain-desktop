<template>
  <div class="top-app-bar">
    <v-icon-button v-if="item" :aria-label="$t('back')" @click="open(library)"><i-material-symbols:arrow-back-rounded /></v-icon-button>
    <div class="title"><span class="collection-name">{{ detail?.name || $t(item ? 'audio_playlists' : 'audio_discover') }}</span></div>
    <div v-if="detail" class="actions">
      <v-text-button v-if="detail.ids" @click="editing = true"><i-material-symbols:add-rounded />{{ $t('audio_add_tracks') }}</v-text-button>
      <template v-if="detail.query">
        <v-filled-button :disabled="playing" @click="playGroup(library, item)"><i-material-symbols:play-arrow-rounded />{{ $t('play_all') }}</v-filled-button>
        <v-text-button :disabled="playing" @click="playGroup(library, item, true)"><i-material-symbols:shuffle-outline-rounded />{{ $t('audio_shuffle') }}</v-text-button>
      </template>
    </div>
  </div>
  <AudiosView v-if="detail?.query" :key="detail.query" :collection-query="detail.query" />
  <div v-else class="scroll-content">
    <template v-if="overview">
      <div v-if="overview.audioArtists.length" class="artists" :aria-label="$t('audio_artists')">
        <v-icon-button :aria-label="$t('audio_previous_artists')" @click="scrollArtists(-1)"><i-material-symbols:chevron-left-rounded /></v-icon-button>
        <div ref="strip" class="strip">
          <div v-for="artist in overview.audioArtists" :key="artist.name" class="artist">
            <button class="collection-name" :title="artist.name" :aria-label="artist.name" @click="open('artists', artist.name)">
              <span class="avatar"><FileThumb :thumb-url="cover(artist.samplePath)" :fallback-src="defaultCover" alt="" /></span>
              {{ artist.name }}
            </button>
            <button class="btn-icon quick-play" :disabled="playing" :aria-label="$t('play') + ' ' + artist.name" @click="playGroup('artists', artist.name)">
              <i-material-symbols:play-arrow-rounded />
            </button>
          </div>
        </div>
        <v-icon-button :aria-label="$t('audio_next_artists')" @click="scrollArtists(1)"><i-material-symbols:chevron-right-rounded /></v-icon-button>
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
        <v-list-item
v-for="entry in overview.audioPlaylists" :key="entry.id" clickable :title="entry.name" :subtitle="$t('audio_track_count', entry.itemCount)"
          @click="open('playlists', entry.id)">
          <template #start><FileThumb :thumb-url="cover(entry.coverCandidatePaths[0])" :fallback-src="defaultCover" alt="" /></template>
          <template #title><button class="collection-name" @click.stop="open('playlists', entry.id)">{{ entry.name }}</button></template>
          <template #end>
            <button class="btn-icon" :disabled="playing || !entry.itemCount" :aria-label="$t('play') + ' ' + entry.name" @click.stop="playGroup('playlists', entry.id)">
              <i-material-symbols:play-arrow-rounded />
            </button>
          </template>
        </v-list-item>
      </template>
      <template v-else>
        <v-list-item v-for="track in recent" :key="track.id" clickable :title="track.title" :subtitle="track.artist" :value="formatDurationMs(track.durationMs)" @click="playTrack(track)">
          <template #start><FileThumb :thumb-url="cover(track.path)" :fallback-src="defaultCover" alt="" /></template>
          <template #title><button class="collection-name" @click.stop="playTrack(track)">{{ track.title }}</button></template>
        </v-list-item>
      </template>
    </ul>
    <NoDataPlaceholder v-else :loading="loading" :placeholder-key="error || (detail || overview ? 'no_data' : '')" :access="temp.app.access" :device-type="temp.app.deviceType" feature="AUDIO" />
  </div>
  <AudioPlaylistModal v-if="editing" :playlist-id="item" :members="detail?.ids" @close="editing = false" @created="open('playlists', $event)" @added="refresh" />
</template>

<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import defaultCover from '@/assets/audio-cover.svg'
import FileThumb from '@/components/files/FileThumb.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { usePlayAudio, usePlayAudioCollection } from '@/hooks/audio-player'
import { getFileId, getFileUrl } from '@/lib/api/file'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import { formatDurationMs } from '@/lib/format'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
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
function cover(path: string) {
  return path && temp.urlTokenKey ? getFileUrl(getFileId(temp.urlTokenKey, path), '&size=SM') : ''
}
</script>

<style scoped>
.artists, .strip, .library-tabs { display: flex; align-items: center; }
.artists { margin: 8px 0; }
.strip { flex: 1; gap: 16px; overflow-x: auto; scroll-snap-type: x proximity; scrollbar-width: none; }
.artist { position: relative; flex: 0 0 80px; scroll-snap-align: start; }
.artist .collection-name { width: 80px; padding: 8px 0; }
.avatar { display: block; margin: 0 auto 8px; width: 64px; height: 64px; }
.avatar img { border-radius: 50%; object-fit: cover; }
.artist .quick-play { position: absolute; top: 40px; right: 0; background: var(--md-sys-color-secondary-container); }
@media (hover: hover) {
  .artist:not(:hover, :focus-within) .quick-play { opacity: 0; pointer-events: none; }
}
.library-tabs { gap: 8px; flex-wrap: wrap; padding: 8px 16px; }
.library-tabs :deep(.v-filter-chip) { border: 0; }
.library-tabs > :last-child { margin-inline-start: auto; }
.collections { margin: 0; padding: 0 8px; }
.collections li { gap: 16px; border-radius: 16px; }
.collections :deep(.start) { width: 48px; height: 48px; }
.collections :deep(img) { width: 100%; height: 100%; object-fit: cover; border-radius: 8px; }
.collection-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.collection-name { background: none; border: 0; color: inherit; font: inherit; padding: 0; cursor: pointer; }
</style>
