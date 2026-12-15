<template>
  <v-icon-button :id="anchor" :aria-label="$t('show_more')" :aria-expanded="open" @click.stop="toggle">
    <i-material-symbols:more-horiz />
  </v-icon-button>
  <delete-confirm-popup v-model="open" :anchor="anchor" :confirming="confirming" :name="name" :loading="deleting" @confirm="remove" @cancel="confirming = false">
    <template #menu>
      <div
        v-for="action in actions" :key="action.label" class="dropdown-item" role="button" tabindex="0"
        @click="action.run()" @keydown.enter.space.prevent="action.run()">
        {{ $t(action.label) }}
      </div>
    </template>
  </delete-confirm-popup>
  <AudioPlaylistModal v-if="renaming" :playlist-id="playlistId" :current-name="name" @changed="emit('changed')" @close="renaming = false" />
</template>

<script setup lang="ts">
import { onDeactivated, ref, useId } from 'vue'
import { showActionError } from '@/hooks/show-action-error'
import { getGraphqlContextKey, gqlFetchOp } from '@/lib/api/gql-client'
import { deleteAudioPlaylistGQL } from '@/lib/api/mutation'
import AudioPlaylistModal from './AudioPlaylistModal.vue'
import { audioData } from './hooks/audio-library'

const props = defineProps<{ playlistId: string; name: string }>()
const emit = defineEmits<{ changed: []; deleted: [] }>()
const anchor = useId()
const open = ref(false)
const confirming = ref(false)
const deleting = ref(false)
const renaming = ref(false)
const actions = [
  { label: 'rename', run: () => { open.value = false; renaming.value = true } },
  { label: 'delete', run: () => { confirming.value = true } },
]
onDeactivated(() => { renaming.value = false })

function toggle() {
  confirming.value = false
  open.value = !open.value
}

async function remove() {
  if (deleting.value) return
  const context = getGraphqlContextKey()
  deleting.value = true
  try {
    const data = audioData(await gqlFetchOp('deleteAudioPlaylistGQL', deleteAudioPlaylistGQL, { id: props.playlistId }, { dedupe: false }))
    if (data.deleteAudioPlaylist && context === getGraphqlContextKey()) emit('deleted')
  } catch (error) {
    if (context === getGraphqlContextKey()) showActionError(error)
  } finally {
    deleting.value = false
  }
}
</script>
