import { isNoteVideo, mediaHtml, videoExtension } from '@/lib/note-media'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import { showActionError } from '@/hooks/show-action-error'
import { useRoute } from 'vue-router'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import toast from '@/components/toaster'
import { useI18n } from 'vue-i18n'
import { initLazyQuery, initQuery, noteGQL, tagsGQL } from '@/lib/api/query'
import type { IItemTagsUpdatedEvent, IItemsTagsUpdatedEvent, INote, ITag } from '@/lib/interfaces'
import { formatTimeAgo } from '@/lib/format'
import { useMarkdown } from '@/hooks/markdown'
import { createNoteGQL, initMutation, updateNoteGQL } from '@/lib/api/mutation'
import { debounce } from '@/lib/array'
import router, { replacePath, replacePathNoReload } from '@/plugins/router'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import { storeToRefs } from 'pinia'
import emitter from '@/plugins/eventbus'
import { upload as uploadFile } from '@/lib/upload/upload'
import { generateRecordId } from '@/lib/record-id.generated'
import { getMarkdownTitle } from '@/lib/strutil'
import type { IUploadItem } from '@/stores/temp'

const dataType = 'NOTE'

export type ViewMode = 'editor' | 'source' | 'preview'

export function useNoteEdit() {
  const mainStore = useMainStore()
  const { t } = useI18n()
  const route = useRoute()
  const id = ref('')
  const note = ref<INote>()
  const title = ref('')
  const content = ref('')
  const markdown = ref('')
  const notSaved = ref(false)
  const viewMode = ref<ViewMode>('editor')
  const uploadingMedia = ref(false)
  const { app, urlTokenKey } = storeToRefs(useTempStore())

  function backToList() {
    const q = router.currentRoute.value.query.q
    replacePath(mainStore, q ? `/notes?q=${q}` : '/notes')
  }

  const { render } = useMarkdown(app, urlTokenKey)

  const { mutate: save, onDone: saveDone } = initMutation({ get document() { return id.value ? updateNoteGQL : createNoteGQL } }, showActionError)
  saveDone((r: any) => {
    note.value = r.data.updateNote ?? r.data.createNote
    notSaved.value = note.value?.content !== content.value
    emitter.emit('notes_actioned', { action: 'save', note: note.value })
    if (!id.value && note.value?.id) {
      id.value = note.value.id
      replacePathNoReload(mainStore, `/notes/${id.value}`)
    }
  })

  let saving = Promise.resolve()
  const saveContent = debounce(() => {
    saving = saving.then(async () => {
      if (note.value?.content === content.value) return
      await save({ ...(id.value ? { id: id.value } : {}), input: { content: content.value, title: getMarkdownTitle(content.value) } })
    })
  }, 500)

  // Registered once here (component scope, auto-stopped on unmount).
  // It used to be re-registered after every fetch completion, accumulating
  // one watcher per tags refresh; suppressContentWatch keeps the load
  // assignment from being treated as a user edit.
  let suppressContentWatch = false
  watch(content, async (value: string) => {
    if (suppressContentWatch) {
      suppressContentWatch = false
      return
    }
    notSaved.value = true
    markdown.value = await render(value)
    saveContent()
  })

  const tags = ref<ITag[]>()
  const { refetch: refetchTags } = initQuery({
    handle: (data: { tags: ITag[] }, error: string) => {
      if (error === AccessErrorCode.NoPermission) tags.value = []
      else if (error) toast(t(error), 'error')
      else if (data) tags.value = data.tags
    },
    document: tagsGQL,
    variables: { type: dataType },
  })

  const { fetch } = initLazyQuery({
    handle: async (data: { note: INote }, error: string) => {
      if (error) toast(t(error), 'error')
      else {
        if (content.value !== data.note.content) suppressContentWatch = true
        note.value = data.note
        title.value = data.note.title
        content.value = data.note.content
        markdown.value = await render(content.value)
        suppressContentWatch = false
      }
    },
    document: noteGQL,
    variables: () => ({ id: id.value }),
    options: { fetchPolicy: 'no-cache' },
  })

  const updatedAtLabel = ref('')
  function refreshUpdatedAtLabel() {
    const time = note.value?.updatedAt
    const relative = time ? formatTimeAgo(time, 'long') : ''
    updatedAtLabel.value = relative ? `${t('updated_at')}: ${relative}` : ''
  }
  watch(() => note.value?.updatedAt, refreshUpdatedAtLabel)
  let updatedAtTimer: ReturnType<typeof setInterval> | undefined

  const print = () => window.print()

  async function handlePasteMedia(files: File[]): Promise<string[]> {
    uploadingMedia.value = true
    const insertedPaths: string[] = []
    try {
      for (const file of files) {
        const video = isNoteVideo(file)
        const ext = file.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? (video ? videoExtension(file.type) : 'png')
        const fileName = `${generateRecordId()}.${ext}`
        const item: IUploadItem = {
          id: generateRecordId(),
          dir: '',
          fileName,
          file,
          status: 'pending',
          uploadedSize: 0,
          error: '',
          isAppFile: true,
        }
        try {
          const result = (await uploadFile(item, false)) as { error?: string } | undefined
          if (item.status === 'done' && item.fileHash) {
            insertedPaths.push(video ? mediaHtml('fid:' + item.fileHash, true) : `![image](fid:${item.fileHash})`)
          } else {
            toast(item.error || result?.error || t('upload_failed'), 'error')
          }
        } catch (error) {
          toast((error instanceof Error ? error.message : typeof error === 'string' ? error : '') || t('upload_failed'), 'error')
        }
      }
    } finally {
      uploadingMedia.value = false
    }
    return insertedPaths
  }

  function setViewMode(mode: ViewMode) {
    viewMode.value = mode
  }

  const itemTagsUpdatedHandler = (event: IItemTagsUpdatedEvent) => {
    if (event.type === dataType) fetch()
  }
  const itemsTagsUpdatedHandler = (event: IItemsTagsUpdatedEvent) => {
    if (event.type === dataType) fetch()
  }
  const refetchTagsHandler = (type: string) => {
    if (type === dataType) refetchTags()
  }

  onMounted(() => {
    updatedAtTimer = setInterval(refreshUpdatedAtLabel, 30_000)
    id.value = route.params.id as string
    if (id.value === 'create') id.value = ''
    if (id.value) fetch()
    emitter.on('item_tags_updated', itemTagsUpdatedHandler)
    emitter.on('items_tags_updated', itemsTagsUpdatedHandler)
    emitter.on('refetch_tags', refetchTagsHandler)
  })

  onUnmounted(() => {
    clearInterval(updatedAtTimer)
    emitter.off('item_tags_updated', itemTagsUpdatedHandler)
    emitter.off('items_tags_updated', itemsTagsUpdatedHandler)
    emitter.off('refetch_tags', refetchTagsHandler)
  })

  return {
    id, note, title, content, markdown, notSaved, dataType, tags, viewMode,
    uploadingMedia, t, backToList, updatedAtLabel, print,
    handlePasteMedia, setViewMode,
  }
}
