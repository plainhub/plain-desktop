import { showActionError } from '@/hooks/show-action-error'
import { initMutation, addAudioToQueueGQL, removeAudioFromQueueGQL } from '@/lib/api/mutation'
import emitter from '@/plugins/eventbus'
import { ref } from 'vue'
import toast from '@/components/toaster'
import { useI18n } from 'vue-i18n'
import type { IAudio } from '@/lib/interfaces'
import { useAudioPlaylistStore } from '@/hooks/audio-playlist-store'
import { usePlayAudio } from '@/hooks/audio-player'

export const useAddToPlaylist = (clearSelection?: () => void) => {
  const { mutate, loading, onDone } = initMutation({
    document: addAudioToQueueGQL,
  }, showActionError)

  const {
    mutate: removeFromPlaylist,
    loading: removeLoading,
    onDone: removeDone,
  } = initMutation({
    document: removeAudioFromQueueGQL,
  }, showActionError)

  const { t } = useI18n()
  const playlistStore = useAudioPlaylistStore()

  onDone(() => {
    playlistStore.refetch()
    clearSelection?.()
  })

  removeDone(() => {
    playlistStore.refetch()
  })

  return {
    loading,
    removeLoading,
    isInPlaylist: (item: Pick<IAudio, 'id'>) => playlistStore.queuedIds.value.has(item.id),
    addItemsToPlaylist: (e: MouseEvent, selectedIds: string[], realAllChecked: boolean, query: string) => {
      let q = query || 'trash:false'
      if (!realAllChecked) {
        if (selectedIds.length === 0) {
          toast(t('select_first'), 'error')
          return
        }
        q = `ids:${selectedIds.join(',')}`
      }
      mutate({ query: q })
    },
    addToPlaylist: (e: MouseEvent, item: IAudio) => {
      mutate({ query: `ids:${item.id}` })
    },
    removeFromPlaylist: (e: MouseEvent, item: IAudio) => {
      removeFromPlaylist({ mediaId: item.id })
    },
  }
}

export const useAudioPlayer = (isTrash = () => false) => {
  const playPath = ref('')

  const { play, loading } = usePlayAudio(true)

  return {
    loading,
    playPath,
    play: (item: IAudio) => {
      playPath.value = item.path
      return play({ ...item, mediaId: item.id, direct: isTrash() })
    },
    pause: () => {
      emitter.emit('pause_audio')
    },
  }
}
