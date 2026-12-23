<template>
  <AudioListItem
    v-for="(item, i) in items" :key="item.id" :item="item" :index="i" :is-phone="compact" :show-updated-at="showUpdatedAt">
    <template #actions>
      <AudioActionButtons
        :item="item"
        :animating="animatingIds.includes(item.id)" :queued="isInPlaylist(item)"
        :play-loading="playLoading && item.path === playPath" :playing="isAudioPlaying(item)" :pause="pause"
        @toggle-queue="toggleQueue($event, item)" />
    </template>
  </AudioListItem>
</template>

<script setup lang="ts">
import { inject, provide, ref } from 'vue'
import { audioPlayback } from '@/hooks/audio-playlist-store'
import { mediaActionsKey, mediaSelectionKey, type Selection } from '@/hooks/media-item'
import type { IAudioWithFileId } from '@/lib/interfaces'
import { useTempStore } from '@/stores/temp'
import AudioActionButtons from './AudioActionButtons.vue'
import AudioListItem from './AudioListItem.vue'
import { type useAddToPlaylist, useAudioPlayer } from './hooks/useAudiosHooks'

const props = defineProps<{
  items: IAudioWithFileId[]
  compact: boolean
  showUpdatedAt: boolean
  selection?: Selection
  queue: ReturnType<typeof useAddToPlaylist>
}>()
const temp = useTempStore()
const { filter } = inject(mediaActionsKey)!
const { addToPlaylist, removeFromPlaylist, isInPlaylist } = props.queue
const animatingIds = ref<string[]>([])
const isAudioPlaying = (item: IAudioWithFileId) => temp.audioPlaying && audioPlayback.value.mediaId === item.id
const { play, playPath, loading: playLoading, pause } = useAudioPlayer(() => !!filter.trash)
provide(mediaSelectionKey, { selection: props.selection, view: index => play(props.items[index]!) })

function toggleQueue(event: MouseEvent, item: IAudioWithFileId) {
  const update = isInPlaylist(item) ? removeFromPlaylist : addToPlaylist
  animatingIds.value.push(item.id)
  setTimeout(() => {
    update(event, item)
    setTimeout(() => { animatingIds.value = animatingIds.value.filter(id => id !== item.id) }, 200)
  }, 150)
}
</script>
