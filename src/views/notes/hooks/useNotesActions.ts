import { showActionError } from '@/hooks/show-action-error'
import { GqlError } from '@/lib/api/gql-error'
import { encodeBase64 } from '@/lib/strutil'
import { ref } from 'vue'
import type { INote } from '@/lib/interfaces'
import { useDelete } from '@/hooks/list'
import { deleteNotesGQL, initMutation, deleteNoteGQL } from '@/lib/api/mutation'
import { exportNotesGQL } from '@/lib/api/query'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { useNotesRestore, useNotesTrash } from '@/hooks/notes'
import { replacePath } from '@/plugins/router'
import { useMainStore } from '@/stores/main'
import { DataType } from '@/lib/data'
import type { Ref } from 'vue'
import { startGeneratedDownload } from '@/lib/download-batch'
import { ZipWriter } from '@/lib/zip-writer'

interface UseNotesActionsOptions {
  items: Ref<INote[]>
  selectedIds: Ref<string[]>
  realAllChecked: Ref<boolean>
  q: Ref<string>
  total: Ref<number>
  clearSelection: () => void
  fetch: () => void
}

export function useNotesActions(opts: UseNotesActionsOptions) {
  const { items, selectedIds, realAllChecked, q, total, clearSelection, fetch } = opts
  const mainStore = useMainStore()
  const dataType = DataType.NOTE

  const { deleteItems, confirmingDelete, deleteCount, deleteLoading, doDeleteItems, cancelDeleteItems } = useDelete(deleteNotesGQL, opts, q, () => {
    clearSelection()
    fetch()
  })

  const { trashLoading, trash } = useNotesTrash(clearSelection, fetch)
  const { restoreLoading, restore } = useNotesRestore(clearSelection, fetch)

  function getQuery() {
    return realAllChecked.value ? q.value : `ids:${selectedIds.value.join(',')}`
  }

  function exportNotes() {
    const query = getQuery()
    const execute = bindGraphqlClient()
    return startGeneratedDownload('notes.zip', async signal => {
      const result = await execute<{ exportNotes: string }>(exportNotesGQL, { query })
      if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
      const notes: INote[] = JSON.parse(result.data.exportNotes)
      const zip = new ZipWriter()
      for (const note of notes) {
        zip.addFile([`${(note.title || 'untitled').substring(0, 100)}.md`], note.content || '')
      }
      return zip.generate(signal)
    }).finished
  }

  const { mutate: doDeleteNote, onDone: onDeleteNoteDone } = initMutation({ document: deleteNoteGQL }, showActionError)
  const pendingDeleteNote = ref<INote | null>(null)

  onDeleteNoteDone(() => {
    const item = pendingDeleteNote.value
    if (item) {
      items.value = items.value.filter((it) => it.id !== item.id)
      clearSelection()
      total.value--
      pendingDeleteNote.value = null
    }
  })

  function deleteItem(item: INote) {
    pendingDeleteNote.value = item
    doDeleteNote({ query: `ids:${item.id}` })
  }

  function viewUrl(item: INote) {
    const qVal = q.value ? encodeBase64(q.value) : ''
    return qVal ? `/notes/${item.id}?q=${qVal}` : `/notes/${item.id}`
  }

  function view(item: INote) {
    replacePath(mainStore, viewUrl(item))
  }

  return {
    deleteItems, confirmingDelete, deleteCount, deleteLoading, doDeleteItems, cancelDeleteItems, deleteItem,
    exportNotes, getQuery, trashLoading, trash, restoreLoading, restore,
    view, viewUrl,
  }
}
