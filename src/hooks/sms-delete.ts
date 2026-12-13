import { showActionError } from '@/hooks/show-action-error'
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { initMutation, runMutation, deleteSmsGQL } from '@/lib/api/mutation'
import emitter from '@/plugins/eventbus'

/**
 * Whether real (system-provider) SMS deletion is possible right now:
 * the phone reports the ADB (Shizuku) permission in its `app` query.
 */
export const useSmsDeleteAvailable = () => {
  const { app } = storeToRefs(useTempStore())
  const available = computed(() => app.value?.access?.includes('ADB') === true)

  return { available }
}

export const useSmsDelete = () => {
  const { mutate } = initMutation({ document: deleteSmsGQL }, showActionError)
  return {
    async delete(query: string) {
      const success = await runMutation(mutate, { query })
      if (success) emitter.emit('media_items_actioned', { type: 'SMS', action: 'DELETE', query })
      return success
    },
  }
}
