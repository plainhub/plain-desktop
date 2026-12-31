<template>
  <Teleport v-if="isActive" to="#header-end-slot" defer>
    <v-icon-button :aria-label="$t('refresh')" v-tooltip="$t('refresh')" @click="() => refetch()">
      <i-material-symbols:refresh-rounded />
    </v-icon-button>
    <v-icon-button :aria-label="$t('files')" v-tooltip="$t('files')" @click.prevent="openFolder">
      <i-lucide:folder />
    </v-icon-button>
  </Teleport>
  <div class="top-app-bar">
    <div class="title">
      <template v-if="showTransportSlot">
        <span class="chat-title-name">{{ pageTitle }}</span>
        <span class="chat-transport-slot">
          <span v-if="transportType" v-tooltip="transportLabel" class="chat-transport-icon" role="img" :aria-label="transportLabel">
            <i-material-symbols:wifi-rounded v-if="transportType === 'LAN'" aria-hidden="true" />
            <i-material-symbols:wifi-tethering-rounded v-else-if="transportType === 'AWARE'" aria-hidden="true" />
            <i-material-symbols:bluetooth-rounded v-else aria-hidden="true" />
          </span>
        </span>
      </template>
      <template v-else>{{ pageTitle }}</template>
    </div>
  </div>
  <div ref="scrollContainer" class="chat-view-body" @scroll="onBodyScroll">
    <div v-if="loading && messages.length === 0" class="loading-state">
      <v-circular-progress indeterminate class="sm" />
    </div>
    <template v-else>
      <ChatMessageItem
        v-for="(chatItem, index) of visibleItems"
        :key="chatItem.id"
        :data="chatItem"
        :show-date="dateVisible(chatItem, index)"
        :sender-name="getSenderName(chatItem)"
        :sending-status="sendingText(chatItem.id)"
        :local-outgoing="isLocalOutgoing(chatItem.id)"
        :delete-loading="deleteLoading"
        :download-info="downloadProgress[chatItem.id] ?? null"
        :peer="peer"
        @delete="deleteMessage"
        @forward="handleForward"
        @edit="handleEdit"
        @retry="handleRetry"
        @download-action="handleDownloadAction"
      />
    </template>
  </div>
  <div v-if="notAllowChat" class="chat-notice">{{ noticeText }}</div>
  <ChatInput v-else :key="chatId" v-model="chatText" :create-loading="sending || sharingFolder" :attachments="activeDraft.items" :format="activeDraft.format" @send-message="handleSend" @stage-attachments="stageAttachments" @remove-attachment="removeAttachment" @toggle-format="toggleFormat" @request-capture="handleCaptureRequest" @share-folder="shareFolder" />
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch, onActivated, onDeactivated, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { showActionError } from '@/hooks/show-action-error'
import { useChatDraft } from './hooks/chat-draft'
import { useChatFolderShare } from './hooks/chat-folder-share'
import { generateRecordId } from '@/lib/record-id.generated'
import { formatDate } from '@/lib/format'
import ChatInput from './ChatInput.vue'
import ChatMessageItem from './ChatMessageItem.vue'
import EditChatTextModal from './components/EditChatTextModal.vue'
import { editableChatText } from '@/lib/chat/editable-chat-text'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import ForwardMessageModal from './ForwardMessageModal.vue'
import { openModal } from '@/components/modal'
import { useChatRouteId } from './hooks/chat-route'
import { useChatData } from './hooks/chat-data'
import { useChatMessages } from './hooks/chat-messages'
import { useChatUpload } from './hooks/chat-upload'
import type { ChatTextFormat, DraftAttachment, StagedAttachment } from '@/lib/chat/message-draft'
import type { IChatItem } from '@/lib/interfaces'
import { ChannelStatus, PeerStatus } from '@/lib/status'
import { peerCacher } from '@/lib/chat/peer-cacher'
import { isLocalMode } from '@/lib/device/local-mode'
import toast from '@/components/toaster'
import type { ChatCaptureTarget } from '@/lib/screen-capture/tauri-capture-adapter'

const { t } = useI18n()
const { chatId, peerId, channelId, isChannel, appDir, messageId, openFolder } = useChatRouteId()
const { peer, channel, pageTitle, getSenderName } = useChatData(chatId, peerId, isChannel, channelId)

const notAllowChat = computed(() => {
  if (isChannel.value) {
    return !!channel.value && channel.value.status !== ChannelStatus.JOINED
  }
  return peer.value?.status === PeerStatus.UNPAIRED
})

const noticeText = computed(() => {
  if (!isChannel.value && peer.value?.status === PeerStatus.UNPAIRED) {
    return t('unpaired')
  }
  if (channel.value?.status === ChannelStatus.KICKED) {
    return t('channel_kicked_notice')
  }
  return t('channel_left_notice')
})

const chatText = useChatDraft(chatId)

const { chatItems, loading, deleteLoading, scrollContainer, scrollBottom, loadThroughMessage, loadAdjacent, inWindow, retryMessage, deleteMessage, editMessage, refetch } = useChatMessages(chatId, messageId)

const { messages: allMessages, isLocalOutgoing, isPendingPeerSend, sendMessage, retrySend, sendingText, downloadProgress, handleDownloadAction } = useChatUpload(chatId, channelId, appDir, scrollBottom, chatItems)
const showTransportSlot = computed(() => isLocalMode() && !isChannel.value && !!peerId.value && peerId.value !== 'local')
const transportType = computed(() => {
  if (!showTransportSlot.value || notAllowChat.value) return
  const active = peerCacher.currentTransportMap.value.get(peerId.value)
  if (active && allMessages.value.some(isPendingPeerSend)) return active
})
const transportNames = { LAN: 'Wi-Fi', AWARE: 'Wi-Fi Aware', BLE: 'Bluetooth' }
const transportLabel = computed(() => transportType.value ? `${t('sending')} · ${transportNames[transportType.value]}` : '')

type Draft = { items: StagedAttachment[]; format: ChatTextFormat }
const plainDraft: Draft = { items: [], format: 'PLAIN' }
const drafts = ref(new Map<string, Draft>())
const activeDraft = computed(() => drafts.value.get(chatId.value) ?? plainDraft)
const sending = ref(false)
const { sharingFolder, shareFolder } = useChatFolderShare(chatId)
function stageAttachments(items: DraftAttachment[], target = chatId.value) {
  if (!items.length) return
  const draft = drafts.value.get(target) ?? plainDraft
  const staged = items.map(item => ({ ...item, id: generateRecordId() }))
  drafts.value.set(target, { ...draft, items: [...draft.items, ...staged] })
}
function removeAttachment(id: string) {
  const draft = activeDraft.value
  drafts.value.set(chatId.value, { ...draft, items: draft.items.filter(item => item.id !== id) })
}
function toggleFormat() {
  const draft = activeDraft.value
  drafts.value.set(chatId.value, { ...draft, format: draft.format === 'PLAIN' ? 'MARKDOWN' : 'PLAIN' })
}

const isActive = ref(false)
let captureTarget: ChatCaptureTarget | null = null
let captureTargetPromise: Promise<ChatCaptureTarget> | null = null
let captureActivation = 0
let captureDisposed = false

function currentCaptureDestination() {
  return { chatId: chatId.value, channelId: channelId.value, appDir }
}

function showCaptureError(error: unknown) {
  void import('@/views/screen-capture/capture-error-presentation')
    .then((presentation) => presentation.presentCaptureError(error, t))
    .catch(() => toast(t('FAILED'), 'error'))
}

function showCaptureRequestError(context: string, error: unknown) {
  void import('@/lib/screen-capture/tauri-capture-adapter')
    .then((adapter) => adapter.reportTauriCaptureError(context, error))
    .catch(() => console.error(context, error))
  showCaptureError(error)
}

async function loadCaptureTarget(): Promise<ChatCaptureTarget> {
  if (!__IS_TAURI__) throw new Error('screen capture is available only in the desktop app')
  if (!captureTargetPromise) {
    captureTargetPromise = import('@/lib/screen-capture/tauri-capture-adapter')
      .then(async (adapter) => {
        const client = await adapter.getTauriCaptureClient((error) => showCaptureError(error))
        const target = adapter.createChatCaptureTarget(client, async (file, destination) => stageAttachments([{ type: 'IMAGE', file }], destination.chatId))
        captureTarget = target
        if (captureDisposed) target.dispose()
        return target
      })
      .catch((error) => {
        // A transient listener/import failure must be retryable without
        // reloading the whole chat webview.
        captureTargetPromise = null
        throw error
      })
  }
  return captureTargetPromise
}

async function activateCaptureTarget(activation: number) {
  try {
    const target = await loadCaptureTarget()
    if (captureDisposed || !isActive.value || notAllowChat.value || activation !== captureActivation) return
    target.activate(currentCaptureDestination())
  } catch (error) {
    if (!captureDisposed && isActive.value && !notAllowChat.value && activation === captureActivation) showCaptureRequestError('chat capture target activation failed', error)
  }
}

async function handleCaptureRequest() {
  const activation = captureActivation
  try {
    const target = await loadCaptureTarget()
    if (captureDisposed || !isActive.value || notAllowChat.value || activation !== captureActivation) return
    await target.start(currentCaptureDestination())
  } catch (error) {
    if (!captureDisposed && isActive.value && !notAllowChat.value && activation === captureActivation) showCaptureRequestError('chat capture request failed', error)
  }
}

// Render window: mount only the most recent slice of the conversation and
// extend it when the user scrolls to the top. Long conversations would
// otherwise mount hundreds of heavy message components at once.
const messages = computed(() => messageId.value ? allMessages.value.filter(inWindow) : allMessages.value)
const INITIAL_VISIBLE = 60
const VISIBLE_BATCH = 60
const visibleCount = ref(INITIAL_VISIBLE)
const visibleEnd = ref<number>()
const visibleItems = computed(() => {
  const end = Math.min(visibleEnd.value ?? Infinity, messages.value.length)
  return messages.value.slice(Math.max(0, end - visibleCount.value), end)
})

let paging: (() => boolean) | undefined
async function onBodyScroll() {
  const div = scrollContainer.value
  if (!div || paging || !isActive.value || loading.value) return
  const end = Math.min(visibleEnd.value ?? Infinity, messages.value.length)
  const top = div.scrollTop < 80
  const bottom = div.scrollHeight - div.scrollTop - div.clientHeight < 80
  if (!top && !bottom) return
  const height = div.scrollHeight
  const id = messageId.value
  const current = (): boolean => paging === current && isActive.value && !loading.value
  paging = current
  try {
    if (top) {
      if (visibleCount.value >= end && id) {
        const count = await loadAdjacent('before', current)
        if (!count || !current()) return
        if (visibleEnd.value !== undefined) visibleEnd.value += count
      }
      if (visibleCount.value >= (visibleEnd.value ?? messages.value.length)) return
      visibleCount.value += VISIBLE_BATCH
      await nextTick()
      if (current()) div.scrollTop += div.scrollHeight - height
    } else {
      if (end >= messages.value.length && id) await loadAdjacent('after', current)
      if (!current()) return
      const next = Math.min(messages.value.length, end + VISIBLE_BATCH)
      visibleEnd.value = next < messages.value.length ? next : undefined
      visibleCount.value += next - end
    }
  } catch (error) {
    if (current()) showActionError(error)
  } finally {
    if (paging === current) paging = undefined
  }
}

watch([chatId, messageId, loading, isActive], async ([, id, fetching, active], _, onCleanup) => {
  paging = undefined
  if (!id || fetching || !active) return
  let canceled = false
  onCleanup(() => { canceled = true })
  const current = () => !canceled && isActive.value && !loading.value
  // The conversation query starts on the next tick after KeepAlive reactivates the page.
  await nextTick()
  if (!current()) return
  try {
    await loadThroughMessage(id, current)
    if (!current()) return
    const index = messages.value.findIndex(item => item.id === id)
    if (index < 0) {
      toast(t('search_no_results'), 'error')
      return
    }
    const end = index + INITIAL_VISIBLE / 2
    visibleEnd.value = end < messages.value.length ? end : undefined
    visibleCount.value = INITIAL_VISIBLE
    await nextTick()
    if (!current()) return
    scrollContainer.value?.querySelector(`[data-message-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' })
  } catch (error) {
    if (current()) showActionError(error)
  }
}, { flush: 'post' })

function dateVisible(item: IChatItem, index: number): boolean {
  if (index === 0) return true
  const prev = visibleItems.value[index - 1]
  return prev != null && formatDate(prev.createdAt) !== formatDate(item.createdAt)
}

async function handleSend() {
  const text = chatText.value
  const draft = activeDraft.value
  if (sending.value || (!text.trim() && !draft.items.length)) return
  sending.value = true
  drafts.value.delete(chatId.value)
  chatText.value = ''
  try {
    await sendMessage(draft.items, text, draft.format)
  } finally {
    sending.value = false
  }
}

function handleRetry(id: string) {
  if (isLocalOutgoing(id)) void retrySend(id)
  else void retryMessage(id)
}

function handleForward(item: IChatItem) {
  openModal(ForwardMessageModal, { message: item, excludeChatId: chatId.value })
}

function handleEdit(item: IChatItem) {
  const text = isLocalOutgoing(item.id) ? undefined : editableChatText(item)
  if (!text) return
  const target = chatId.value
  const context = getGraphqlContextKey()
  void openModal(EditChatTextModal, {
    text,
    onSave: (next: string) => isActive.value && chatId.value === target && getGraphqlContextKey() === context
      ? editMessage(item.id, next) : Promise.resolve(false),
  })
}

onActivated(() => {
  isActive.value = true
  captureActivation += 1
  if (__IS_TAURI__ && !notAllowChat.value) void activateCaptureTarget(captureActivation)
})
onDeactivated(() => {
  isActive.value = false
  captureActivation += 1
  captureTarget?.deactivate()
})
watch([chatId, channelId, notAllowChat], () => {
  captureActivation += 1
  captureTarget?.deactivate()
  if (__IS_TAURI__ && isActive.value && !notAllowChat.value) {
    void activateCaptureTarget(captureActivation)
  }
})
watch([chatId, messageId], () => {
  visibleCount.value = INITIAL_VISIBLE
  visibleEnd.value = undefined
})
onUnmounted(() => {
  captureDisposed = true
  captureActivation += 1
  captureTarget?.dispose()
  void captureTargetPromise?.then((target) => target.dispose()).catch(() => {})
})
</script>

<style lang="scss">
.page-content .main-chat {
  display: flex;
  flex-direction: column;
}
</style>

<style lang="scss" scoped>
.chat-title-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-transport-slot {
  flex: 0 0 18px;
  height: 18px;
}

.chat-transport-icon {
  display: flex;
  width: 18px;
  height: 18px;
  color: #2e7d32;
  animation: chat-transport-pulse 1.3s ease-in-out infinite alternate;
  svg {
    width: 100%;
    height: 100%;
  }
}
:root.dark .chat-transport-icon {
  color: #a5d6a7;
}
@keyframes chat-transport-pulse {
  from { opacity: .6; transform: scale(1); }
  to { opacity: 1; transform: scale(1.12); }
}
@media (prefers-reduced-motion: reduce) {
  .chat-transport-icon { animation: none; }
}

.chat-view-body {
  flex: 1;
  overflow-y: auto;
}

.loading-state {
  display: flex;
  justify-content: center;
  padding: 40px;
}

.chat-notice {
  padding: 12px 16px;
  text-align: center;
  font-size: 14px;
  color: var(--md-sys-color-on-surface);
}
</style>
