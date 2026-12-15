<template>
  <div class="top-app-bar">
    <v-icon-button v-if="item" :aria-label="$t('back')" @click="open()"><i-material-symbols:arrow-back-rounded /></v-icon-button>
    <div class="title"><span class="collection-name">{{ detail?.name || $t(library === 'artists' ? 'audio_artists' : 'audio_playlists') }}</span></div>
    <div v-if="detail?.query" class="actions">
      <v-filled-button :disabled="playing" @click="playGroup(item)"><i-material-symbols:play-arrow-rounded />{{ $t('play_all') }}</v-filled-button>
      <v-text-button :disabled="playing" @click="playGroup(item, true)"><i-material-symbols:shuffle-outline-rounded />{{ $t('audio_shuffle') }}</v-text-button>
    </div>
  </div>
  <AudiosView v-if="detail?.query" :key="detail.query" :collection-query="detail.query" />
  <div v-else class="scroll-content">
    <ul v-if="entries.length" class="collections">
      <v-list-item
        v-for="entry in entries" :key="entry.key" clickable :title="entry.name" :subtitle="$t('audio_track_count', entry.itemCount)"
        @click="open(entry.key)">
        <template #start>
          <FileThumb :thumb-url="cover(entry.cover)" :fallback-src="defaultCover" alt="" :class="{ artist: library === 'artists' }" />
        </template>
        <template #title><button class="collection-name" @click.stop="open(entry.key)">{{ entry.name }}</button></template>
        <template #end>
          <button class="btn-icon" :disabled="playing || !entry.itemCount" :aria-label="$t('play') + ' ' + entry.name" @click.stop="playGroup(entry.key)">
            <i-material-symbols:play-arrow-rounded />
          </button>
        </template>
      </v-list-item>
    </ul>
    <NoDataPlaceholder v-else :loading="loading" :placeholder-key="error" :access="temp.app.access" :device-type="temp.app.deviceType" feature="AUDIO" />
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import defaultCover from '@/assets/audio-cover.svg'
import FileThumb from '@/components/files/FileThumb.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { usePlayAudioCollection } from '@/hooks/audio-player'
import { getFileId, getFileUrl } from '@/lib/api/file'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import AudiosView from './AudiosView.vue'
import { collectionQuery, useAudioLibrary, type AudioLibraryKind } from './hooks/audio-library'

const props = defineProps<{ library: AudioLibraryKind; item: string }>()
const router = useRouter()
const main = useMainStore()
const temp = useTempStore()
const { entries, detail, loading, error } = useAudioLibrary(props.library, props.item)
const { play, loading: playing } = usePlayAudioCollection()

function open(item?: string) {
  void router.push({ path: '/audios', query: { library: props.library, item } })
}
function playGroup(key: string, shuffle = false) {
  void play(collectionQuery(props.library, key), main.audioSortBy, shuffle)
}
function cover(path: string) {
  return path && temp.urlTokenKey ? getFileUrl(getFileId(temp.urlTokenKey, path), '&size=SM') : ''
}
</script>

<style scoped>
.collections { margin: 0; padding: 0 8px; }
.collections li { gap: 16px; border-radius: 16px; }
.collections :deep(.start) { width: 48px; height: 48px; }
.collections :deep(img) { width: 100%; height: 100%; object-fit: cover; border-radius: 8px; }
.collections :deep(img.artist) { border-radius: 50%; }
.collection-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.collection-name { background: none; border: 0; color: inherit; font: inherit; padding: 0; cursor: pointer; }
</style>
