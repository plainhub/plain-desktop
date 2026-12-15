<template>
  <div class="quick-content-main">
    <div class="top-app-bar">
      <button v-tooltip="$t('close')" class="btn-icon" :aria-label="$t('close')" @click.prevent="store.quick = ''">
        <i-material-symbols:arrow-back-rounded />
      </button>
      <div class="title">{{ $t('audio_player') }}</div>
      <button v-tooltip="$t('show_more')" class="btn-icon" :aria-label="$t('show_more')" :aria-expanded="nativeControls" @click="nativeControls = !nativeControls">
        <i-material-symbols:more-horiz />
      </button>
    </div>
    <div class="quick-content-body player">
      <div class="now-playing">
        <div v-if="path" class="track-header">
          <div class="track-info">
            <div class="image-container cover">
              <FileThumb :thumb-url="cover" alt="" :fallback-src="defaultCover" />
            </div>
            <div class="metadata">
              <div class="song" :title="title">{{ title }}</div>
              <div v-if="current?.artist && !fileAudio.path.value" class="artist">{{ current.artist }}</div>
            </div>
            <button class="btn-icon" :aria-label="$t(showLyrics ? 'playlist' : 'lyrics')" @click="showLyrics = !showLyrics">
              <i-material-symbols:expand-more-rounded v-if="showLyrics" />
              <i-lucide:scroll-text v-else />
            </button>
          </div>
          <button v-if="!showLyrics && preview" class="preview" @click="showLyrics = true">
            <span :class="{ highlighted: lyrics.index.value >= 0 }">{{ preview }}</span>
          </button>
        </div>
        <audio v-show="nativeControls" ref="audioRef" controls :src="source || undefined" @volumechange="readVolume" />
        <AudioTimeline v-if="!nativeControls" :key="path" />
        <div class="controls">
          <button v-tooltip="$t(modeLabel)" class="btn-icon" :aria-label="$t(modeLabel)" :disabled="!queueTotal" @click="changeMode">
            <i-material-symbols:shuffle-outline-rounded v-if="mode === 'SHUFFLE'" />
            <i-material-symbols:repeat-rounded v-else-if="mode === 'REPEAT'" />
            <i-material-symbols:repeat-one-rounded v-else />
          </button>
          <button class="btn-icon" :aria-label="$t('play_previous')" :disabled="!queueTotal" @click="playPrev">
            <i-material-symbols:skip-previous-outline-rounded />
          </button>
          <button
            class="btn-icon play" :aria-label="$t(fileAudio.paused.value ? 'play' : 'pause')" :disabled="!source && !queueTotal"
            @click="source ? togglePlayback() : playNext()">
            <i-material-symbols:play-arrow-rounded v-if="fileAudio.paused.value" />
            <i-material-symbols:pause-rounded v-else />
          </button>
          <button class="btn-icon" :aria-label="$t('play_next')" :disabled="!queueTotal" @click="playNext">
            <i-material-symbols:skip-next-outline-rounded />
          </button>
          <VolumeButton v-if="visible" :model-value="volume" :label="$t('audio_volume')" borderless @update:model-value="setVolume" />
        </div>
      </div>
      <div class="tabs">
        <v-text-button :aria-pressed="!showLyrics" @click="showLyrics = false">{{ $t('playlist') }} {{ queueTotal }}</v-text-button>
        <v-text-button :aria-pressed="showLyrics" @click="showLyrics = true">{{ $t('lyrics') }}</v-text-button>
        <v-icon-button v-if="!showLyrics && queueTotal" v-tooltip="$t('clear_list')" class="clear" :aria-label="$t('clear_list')" :loading="clearLoading" @click.prevent="clearPlaylist">
          <i-material-symbols:delete-forever-outline-rounded />
        </v-icon-button>
      </div>
      <AudioLyrics v-if="showLyrics" :lyrics="lyrics" @back="showLyrics = false" />
      <AudioQueue
        v-show="!showLyrics" :items="playlistAudios" :current="current" :total="queueTotal" :loading="queueLoading"
        @play="playItem" @remove="deleteItem" @more="loadMore" @reorder="reorder" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useFileAudio } from '@/hooks/file-audio'
import { useAudioPlaylist } from '@/hooks/audio-player'
import { audioPlayback } from '@/hooks/audio-playlist-store'
import { useAudioLyrics } from '@/hooks/audio-lyrics'
import { getFileId, getFileUrl } from '@/lib/api/file'
import { getFileName } from '@/lib/file-path'
import type { IAudioItem } from '@/lib/interfaces'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import AudioQueue from './audio/AudioQueue.vue'
import AudioLyrics from './audio/AudioLyrics.vue'
import AudioTimeline from './AudioTimeline.vue'
import VolumeButton from './VolumeButton.vue'
import defaultCover from '@/assets/audio-cover.svg'
import FileThumb from './files/FileThumb.vue'

const store = useMainStore()
const temp = useTempStore()
const fileAudio = useFileAudio()
const audioRef = fileAudio.element
const { mode, playlistAudios, queueTotal, queueLoading, loadMore, current, src, clearLoading, togglePlayback,
  playPrev, playNext, changeMode, playItem, deleteItem, clearPlaylist, onReorder } = useAudioPlaylist(audioRef, fileAudio)
const visible = computed(() => store.quick === 'audio')
const source = computed(() => fileAudio.path.value ? fileAudio.src.value : src.value)
const path = computed(() => fileAudio.path.value || audioPlayback.value.path || '')
const title = computed(() => fileAudio.name.value || current.value?.title || getFileName(path.value))
const cover = computed(() => {
  if (!visible.value || !path.value || !temp.urlTokenKey) return ''
  const id = getFileId(temp.urlTokenKey, path.value, audioPlayback.value.mediaId ?? '')
  return getFileUrl(id, '&size=SM')
})
const nativeControls = ref(false)
const showLyrics = ref(false)
const lyrics = useAudioLyrics(computed(() => visible.value ? path.value : ''), fileAudio.position)
const preview = computed(() => lyrics.lines.value[Math.max(0, lyrics.index.value)]?.text)
const modeLabel = computed(() => ({ REPEAT: 'audio_repeat', REPEAT_ONE: 'repeat_one', SHUFFLE: 'audio_shuffle' })[mode.value])
const volume = ref(1)
function readVolume() {
  const audio = audioRef.value!
  volume.value = audio.muted ? 0 : audio.volume
}
function setVolume(value: number) {
  const audio = audioRef.value!
  audio.volume = value
  audio.muted = false
}
function reorder(items: IAudioItem[]) {
  playlistAudios.value = items
  void onReorder()
}
</script>

<style scoped lang="scss">
.player {
  display: flex;
  flex-direction: column;
  min-height: 0;
  font-variant-numeric: tabular-nums;
}
.now-playing {
  padding: 8px 24px;
  background: linear-gradient(155deg, var(--md-sys-color-surface-variant), var(--md-sys-color-surface-container-low));
}
.track-info, .controls, .tabs { display: flex; align-items: center; }
.track-header { display: grid; grid-template-rows: 56px 24px; grid-template-columns: minmax(0, 1fr); gap: 8px; margin-bottom: 4px; }
.track-info { gap: 16px; }
.cover { flex: 0 0 48px; height: 48px; border-radius: 16px; overflow: hidden; }
.metadata { flex: 1; min-width: 0; }
.song, .artist, .preview span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.song { font-size: 1.25rem; font-weight: 600; }
.artist, .preview { font-size: .875rem; color: var(--md-sys-color-on-surface-variant); }
.artist { margin-top: 4px; }
.preview {
  display: block;
  width: 100%;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
}
.preview span { display: block; }
.highlighted { color: var(--md-sys-color-primary); font-size: 1rem; font-weight: 600; }
audio { display: block; width: 100%; }
.controls { justify-content: space-between; margin-top: 4px; }
.controls button.btn-icon.play {
  width: 40px; height: 40px; flex-basis: 40px;
  :deep(svg) { width: 24px; height: 24px; }
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);
}
.tabs {
  padding: 8px 16px;
  gap: 8px;
  flex-wrap: wrap;
  [aria-pressed] { border-radius: 16px; }
  [aria-pressed=true] { background: var(--md-sys-color-surface-variant); font-weight: 600; }
  [aria-pressed=false] { color: var(--md-sys-color-on-surface-variant); }
}
.clear { margin-inline-start: auto; }
.player > .queue, .player > .lyrics { flex: 1; min-height: 120px; }
.btn-icon:focus-visible, .preview:focus-visible { outline: 2px solid var(--md-sys-color-primary); }
</style>
