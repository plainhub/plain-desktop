<template>
  <v-modal @close="close">
    <template #headline>{{ $t(members ? 'audio_add_tracks' : playlistId ? 'rename' : 'audio_new_playlist') }}</template>
    <template #content>
      <v-text-field v-if="!members" ref="input" v-model="name" :placeholder="$t('name')" @keyup.enter="submit" />
      <template v-else>
        <ul v-if="tracks?.items.length" class="tracks">
          <v-list-item
            v-for="track in tracks.items" :key="track.id" :title="track.title" :subtitle="track.artist"
            :clickable="!existing.has(track.id)" :active="selected.has(track.id)" @click="toggle(track.id)">
            <template #start>
              <i-material-symbols:check-rounded v-if="existing.has(track.id)" />
              <v-checkbox v-else :label="track.title" :checked="selected.has(track.id)" @click.stop="toggle(track.id)" />
            </template>
          </v-list-item>
        </ul>
        <p v-else>{{ $t(error || (loading ? 'loading' : 'no_data')) }}</p>
        <v-pagination v-if="tracks?.total && tracks.total > limit" :total="tracks.total" :page="page" :limit="limit" :go="go" />
      </template>
    </template>
    <template #actions>
      <v-text-button :disabled="saving" @click="close">{{ $t('cancel') }}</v-text-button>
      <v-filled-button :disabled="!valid" :loading="saving" @click="submit">{{ $t(members ? 'add' : playlistId ? 'rename' : 'create') }}</v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { audioSelectionQuery } from '@/hooks/audio-player'
import { showActionError } from '@/hooks/show-action-error'
import { getGraphqlContextKey, gqlFetchOp } from '@/lib/api/gql-client'
import { addAudioPlaylistItemsGQL, createAudioPlaylistGQL, updateAudioPlaylistGQL } from '@/lib/api/mutation'
import { audiosGQL } from '@/lib/api/query'
import { audioData, useAudioRequest } from './hooks/audio-library'

const props = defineProps<{ playlistId: string; members?: string[]; currentName?: string }>()
const emit = defineEmits<{ close: []; created: [id: string]; changed: [] }>()
const name = ref(props.currentName ?? '')
const input = ref<{ focus: () => void }>()
onMounted(() => input.value?.focus())
const selected = ref(new Set<string>())
const existing = computed(() => new Set(props.members))
const saving = ref(false)
const valid = computed(() => props.members ? selected.value.size > 0 : !!name.value.trim() && name.value.trim() !== props.currentName)
const limit = 50
const page = ref(1)
const { result: tracks, loading, error, refresh } = useAudioRequest(props.members ? async () => {
  return audioData(await gqlFetchOp('audiosGQL', audiosGQL, {
    query: '', offset: (page.value - 1) * limit, limit, sortBy: 'TITLE_ASC', skipCount: false,
  }, { fresh: true }))
} : undefined)

function go(value: number) {
  page.value = value
  tracks.value = undefined
  refresh()
}
function toggle(id: string) {
  if (existing.value.has(id) || saving.value) return
  if (selected.value.has(id)) selected.value.delete(id)
  else selected.value.add(id)
}
function close() {
  if (!saving.value) emit('close')
}

const context = getGraphqlContextKey()
let mounted = true
const active = () => mounted && context === getGraphqlContextKey()
onUnmounted(() => { mounted = false })
async function submit() {
  if (saving.value || !valid.value || context !== getGraphqlContextKey()) return
  saving.value = true
  try {
    if (props.members) {
      const variables = { id: props.playlistId, query: audioSelectionQuery([...selected.value]) }
      audioData(await gqlFetchOp('addAudioPlaylistItemsGQL', addAudioPlaylistItemsGQL, variables, { dedupe: false }))
      if (active()) emit('changed')
    } else if (props.playlistId) {
      const variables = { id: props.playlistId, name: name.value.trim() }
      audioData(await gqlFetchOp('updateAudioPlaylistGQL', updateAudioPlaylistGQL, variables, { dedupe: false }))
      if (active()) emit('changed')
    } else {
      const variables = { name: name.value.trim() }
      const data = audioData(await gqlFetchOp('createAudioPlaylistGQL', createAudioPlaylistGQL, variables, { dedupe: false }))
      if (active()) emit('created', data.createAudioPlaylist.id)
    }
    emit('close')
  } catch (error) {
    if (active()) showActionError(error)
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.tracks { margin: 0; padding: 0; }
.tracks li { border-radius: 16px; gap: 8px; }
</style>
