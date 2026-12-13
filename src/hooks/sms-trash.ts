import { showActionError } from '@/hooks/show-action-error'
import { initMutation, runMutation, trashSmsGQL, restoreSmsGQL } from '@/lib/api/mutation'
import emitter from '@/plugins/eventbus'

export const useSmsTrash = () => {
  const { mutate, onDone: onTrashed } = initMutation({
    document: trashSmsGQL,
  }, showActionError)

  const pending: string[] = []

  onTrashed(() => {
    const query = pending.shift()
    if (query === undefined) return
    emitter.emit('media_items_actioned', { type: 'SMS', action: 'trash', query })
  })

  return {
    trash(query: string) {
      pending.push(query)
      mutate({ query })
    },
  }
}

export const useSmsRestore = () => {
  const { mutate } = initMutation({ document: restoreSmsGQL }, showActionError)
  return {
    async restore(query: string) {
      const success = await runMutation(mutate, { query })
      if (success) emitter.emit('media_items_actioned', { type: 'SMS', action: 'restore', query })
      return success
    },
  }
}
