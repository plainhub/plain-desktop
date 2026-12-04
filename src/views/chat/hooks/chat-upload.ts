import { GqlError } from '@/lib/api/gql-error'
import { computed, shallowReactive, reactive, onMounted, onUnmounted, watch, type ComputedRef, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { IChatItem } from '@/lib/interfaces'
import type { IUploadItem } from '@/stores/temp'
import { useChatFilesUpload } from '@/hooks/upload'
import { useTasks } from './chat'
import { ChatStatus } from '@/lib/status'
import { resetUploadProgress } from '@/lib/upload/batch-progress'
import { removeUpload } from '@/lib/upload/upload-queue'
import { normalizeChatItem } from './chat-subscriptions'
import { generateRecordId } from '@/lib/record-id.generated'
import type { ChatTextFormat, DraftAttachment } from '@/lib/chat/message-draft'
import { formatFileSize } from '@/lib/format'
import { getVideoData, getImageData, isVideo } from '@/lib/file'
import { gqlFetch } from '@/lib/api/gql-client'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { createDownloadGQL, pauseDownloadGQL, resumeDownloadGQL, retryDownloadGQL } from '@/lib/api/mutation'
import emitter from '@/plugins/eventbus'
import { projectChatDownloadProgress, type ChatDownloadProgress, type ChatDownloadProgressItem } from '../chat-download-progress'

export function messageNeedsDownload(item: IChatItem): boolean {
  return item.content.__typename === 'ChatMessageContent' && item.content.items.some(({ attachment }) => attachment.uri.startsWith('fsid:'))
}

type MessageContent = Extract<IChatItem['content'], { __typename: 'ChatMessageContent' }>
type Attachment = MessageContent['items'][number]['attachment'] & { thumbnail: string }
type OutgoingMessage = IChatItem & {
  content: MessageContent & { items: Array<{ type: DraftAttachment['type']; attachment: Attachment }> }
}

interface OutgoingTask {
  item: OutgoingMessage
  uploads: IUploadItem[]
  existingIds?: Set<string>
}

function matchesOutgoing(row: IChatItem, item: OutgoingMessage) {
  const saved = row.content
  const local = item.content
  return row.fromId === 'me' && saved.__typename === 'ChatMessageContent'
    && (saved.text ?? '') === (local.text ?? '') && saved.format === local.format && saved.items.length === local.items.length
    && saved.items.every(({ attachment }, index) => attachment.id === local.items[index]!.attachment.id)
}

export function useChatUpload(chatId: ComputedRef<string>, channelId: ComputedRef<string>, appDir: string, scrollBottom: () => void, chatItems: Ref<IChatItem[]>) {
  const { t } = useI18n()
  const { getUploads } = useChatFilesUpload()
  const tasks = useTasks()
  const outgoing = shallowReactive(new Map<string, OutgoingTask>())
  const uploadToMessage = new Map<string, string>()
  const sendingAgg = reactive<Record<string, { uploaded: number; speed: number }>>({})
  const downloadProgress = reactive<Record<string, ChatDownloadProgress>>(Object.create(null))

  const messages = computed(() => {
    const stored = chatItems.value
    let rows = stored
    for (const { item, existingIds } of outgoing.values()) {
      if (item.toId !== chatId.value) continue
      // A creation event can render the server row before the mutation returns its ID.
      if (existingIds && stored.some(row => !existingIds.has(row.id) && matchesOutgoing(row, item))) continue
      if (rows === stored) rows = [...stored]
      const createdAt = Date.parse(item.createdAt)
      const index = rows.findIndex(row => Date.parse(row.createdAt) > createdAt)
      rows.splice(index < 0 ? rows.length : index, 0, item)
    }
    return rows
  })

  function sendingText(messageId: string) {
    const agg = sendingAgg[messageId]
    if (!agg) return t('sending')
    return `${t('sending')} ${formatFileSize(agg.uploaded)} (${formatFileSize(agg.speed)}/s)`
  }

  function updateProgress(id: string, uploads: IUploadItem[]) {
    sendingAgg[id] = {
      uploaded: uploads.reduce((sum, upload) => sum + (upload.uploadedSize || 0), 0),
      speed: uploads.reduce((sum, upload) => sum + (upload.uploadSpeed || 0), 0),
    }
  }

  async function sendMessage(attachments: readonly DraftAttachment[], text: string, format: ChatTextFormat) {
    const uploads = attachments.length ? getUploads(appDir, attachments.map(({ file }) => file)) : []
    const items = uploads.map(({ id, file }, index) => ({
      type: attachments[index]!.type,
      attachment: { id, fileName: file.name, uri: file.name, size: file.size, durationMs: 0, width: 0, height: 0, summary: '', thumbnail: '' },
    }))
    const item: OutgoingMessage = {
      id: 'new_' + generateRecordId(),
      fromId: 'me',
      toId: chatId.value,
      channelId: channelId.value,
      createdAt: new Date().toISOString(),
      content: { __typename: 'ChatMessageContent', text: text || undefined, format, linkPreviews: [], items },
      deliveryResults: [],
      status: ChatStatus.PENDING,
      __typename: 'ChatItem',
    }
    for (const upload of uploads) {
      upload.isAppFile = true
      uploadToMessage.set(upload.id, item.id)
    }
    tasks.register(item, () => {
      outgoing.delete(item.id)
      delete sendingAgg[item.id]
      for (const upload of uploads) {
        uploadToMessage.delete(upload.id)
        if (!upload.fileHash) removeUpload(upload.id)
      }
      for (const { attachment } of items) {
        if (attachment.thumbnail.startsWith('blob:')) URL.revokeObjectURL(attachment.thumbnail)
      }
    })
    scrollBottom()
    await submit(item, uploads)
  }

  async function retrySend(id: string) {
    const task = outgoing.get(id)
    if (task?.item.status !== ChatStatus.FAILED || task.item.toId !== chatId.value) return
    for (const upload of task.uploads) {
      if (!upload.fileHash) resetUploadProgress(upload)
    }
    await submit({ ...task.item, status: ChatStatus.PENDING }, task.uploads)
  }

  async function submit(item: OutgoingMessage, uploads: IUploadItem[]) {
    const id = item.id
    outgoing.set(id, { item, uploads })
    if (uploads.length) updateProgress(id, uploads)
    let sent
    try {
      for (const [index, upload] of uploads.entries()) {
        const attachment = item.content.items[index]!.attachment
        if (upload.fileHash) continue
        upload.status = 'pending'
        upload.error = ''
        if (attachment.thumbnail) continue
        const file = upload.file
        if (file.type.startsWith('video') || isVideo(file.name)) {
          const { durationMs, thumbnail, width, height } = await getVideoData(file)
          Object.assign(attachment, { durationMs, thumbnail, width, height })
        } else if (file.type.startsWith('image')) {
          const { width, height } = await getImageData(file)
          Object.assign(attachment, { width, height })
        }
        if (!outgoing.has(id)) return
        if (!attachment.thumbnail) attachment.thumbnail = URL.createObjectURL(file)
      }
      if (uploads.length) outgoing.set(id, { item: { ...item }, uploads })
      sent = await tasks.enqueue(item, uploads, () => {
        if (!outgoing.has(id)) return false
        const existingIds = new Set(chatItems.value.map(row => row.id))
        outgoing.set(id, { item, uploads, existingIds })
        return true
      })
    } catch {
      if (outgoing.has(id)) outgoing.set(id, { item: { ...item, status: ChatStatus.FAILED }, uploads })
      return
    }
    if (!sent || !outgoing.has(id)) return
    tasks.cancel(id)
    if (chatId.value === item.toId && !chatItems.value.some(row => row.id === sent.id)) {
      chatItems.value = [...chatItems.value, normalizeChatItem(sent)]
      scrollBottom()
    }
  }

  const submittedDownloads = new Set<string>()

  function getPeerIdForItem(item: IChatItem): string {
    if (channelId.value) return item.fromId
    const pid = chatId.value.startsWith('peer:') ? chatId.value.slice(5) : ''
    return pid === 'local' ? '' : pid
  }

  async function triggerPeerDownload(messageId: string, peerId: string) {
    if (!peerId || submittedDownloads.has(messageId)) return
    submittedDownloads.add(messageId)
    try {
      const message = chatItems.value.find((item) => item.id === messageId)
      const fileIds = message?.content.__typename === 'ChatMessageContent'
        ? message.content.items.filter(({ attachment }) => attachment.uri.startsWith('fsid:')).map(({ attachment }) => attachment.id)
        : []
      if (!fileIds?.length) return
      await Promise.all(fileIds.map(async (fileId: string) => {
        const result = await gqlFetch(createDownloadGQL, { input: { chat: { messageId, peerId, fileIds: [fileId] } } })
        if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
      }))
      await refreshDownloads()
    } catch (e) {
      submittedDownloads.delete(messageId)
      console.error(e)
    }
  }

  async function controlDownload(messageId: string, action: 'pause' | 'resume' | 'retry') {
    const taskIds = downloadProgress[messageId]?.taskIds ?? []
    const document = action === 'pause' ? pauseDownloadGQL : action === 'resume' ? resumeDownloadGQL : retryDownloadGQL
    for (const id of taskIds) {
      const result = await gqlFetch(document, { id })
      if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    }
    await refreshDownloads()
  }

  function handleDownloadAction(messageId: string, action: 'pause' | 'resume' | 'retry') {
    void controlDownload(messageId, action).catch(console.error)
  }

  // Auto-trigger download for peer messages with fsid: URIs (mirrors
  // plain-app ChatImageItem's LaunchedEffect).
  watch(
    chatItems,
    (items) => {
      for (const item of items) {
        if (item.id.startsWith('new_')) continue
        if (downloadProgress[item.id]) continue
        if (!messageNeedsDownload(item)) continue
        const peerId = getPeerIdForItem(item)
        if (!peerId) continue
        triggerPeerDownload(item.id, peerId)
      }
    },
    { flush: 'post' }
  )

  // Event bus handlers
  const handlers: Record<string, (...args: any[]) => any> = {}
  let stopDownloads: (() => void) | undefined
  let stopDownloadsAttached: (() => void) | undefined
  let downloadsPending = false
  let downloadsRefreshing = false
  let downloadsActive = false

  async function refreshDownloads() {
    downloadsPending = true
    if (downloadsRefreshing) return
    downloadsRefreshing = true
    try {
      while (downloadsPending && downloadsActive) {
        downloadsPending = false
        const result = await gqlFetch<{ downloads: Array<{ id: string; downloadedBytes: number; totalBytes: number; bytesPerSecond: number; status: string; source: { __typename: string; messageId?: string } }> }>(
          'query ChatDownloadProgress { downloads { id downloadedBytes totalBytes bytesPerSecond status source { __typename ... on ChatDownloadSource { messageId } } } }',
          undefined,
          { fresh: true },
        )
        if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
        if (!downloadsActive) return
        const rows: ChatDownloadProgressItem[] = result.data.downloads
          .filter((task) => task.source.__typename === 'ChatDownloadSource')
          .map((task) => ({ id: task.id, messageId: task.source.messageId!, downloaded: task.downloadedBytes, total: task.totalBytes, speed: task.bytesPerSecond, status: task.status }))
        const { active, finished } = projectChatDownloadProgress(rows, Object.keys(downloadProgress))
        for (const messageId of finished) submittedDownloads.delete(messageId)
        Object.keys(downloadProgress).forEach((key) => delete downloadProgress[key])
        Object.assign(downloadProgress, active)
      }
    } finally {
      downloadsRefreshing = false
    }
  }

  onMounted(() => {
    downloadsActive = true
    handlers.upload_progress = (u: IUploadItem) => {
      const mid = uploadToMessage.get(u.id)
      if (!mid) return
      const task = outgoing.get(mid)
      if (task) updateProgress(mid, task.uploads)
    }
    emitter.on('upload_progress', handlers.upload_progress)

    stopDownloads = graphqlSubscriptions.subscribe('downloadsChanged', refreshDownloads)
    stopDownloadsAttached = graphqlSubscriptions.onAttached(() => { void refreshDownloads().catch(console.error) })
    void refreshDownloads().catch(console.error)
  })

  onUnmounted(() => {
    downloadsActive = false
    stopDownloads?.()
    stopDownloadsAttached?.()
    Object.entries(handlers).forEach(([event, fn]) => emitter.off(event as any, fn))
    for (const id of outgoing.keys()) tasks.cancel(id)
  })

  return { messages, sendMessage, retrySend, sendingText, downloadProgress, handleDownloadAction }
}
