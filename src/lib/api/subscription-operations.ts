import { Capability } from '../capability.generated.js'
import type { AccessFeature } from '@/lib/interfaces'
import { volumeFragment } from './fragments.ts'
import type { SubscriptionField } from './subscription-results'

export interface SubscriptionOperation {
  field: SubscriptionField
  document: string
  access: readonly AccessFeature[]
  capability?: Capability
}
export const clipboardHistoryChanged: SubscriptionOperation = {
  field: 'clipboardHistoryChanged', document: 'subscription { clipboardHistoryChanged }',
  access: ['CLIPBOARD'], capability: Capability.CLIPBOARD,
}
export const fileTasksChanged: SubscriptionOperation = {
  field: 'fileTasksChanged',
  document: 'subscription { fileTasksChanged { id type status error sourcePaths completedPaths createdAt } }',
  access: ['FILES'],
}
export const accessUpdated: SubscriptionOperation = {
  field: 'accessUpdated', document: 'subscription { accessUpdated }', access: [],
}
export const hardwareSessionChanged: SubscriptionOperation = {
  field: 'hardwareSessionChanged',
  document: 'subscription { hardwareSessionChanged { id peerId type status closeReason } }',
  access: [],
}
export const subscriptionOperations: readonly SubscriptionOperation[] = [
  fileTasksChanged,
  { field: 'httpServerChanged', document: 'subscription { httpServerChanged { state { revision restarting httpPort httpsPort error } addresses onlineClients remoteAccess mdnsHostname } }', access: [], capability: Capability.HTTP_SERVER },
  {field: 'pairingRequested', document: 'subscription { pairingRequested { fromId fromName fromIp deviceType verificationCode identityChanged } }', access: []},
  {field: 'pairingStarted', document: 'subscription { pairingStarted { deviceId deviceName error verificationCode } }', access: []},
  {field: 'pairingFailed', document: 'subscription { pairingFailed { deviceId deviceName error } }', access: []},
  {field: 'pairingCanceled', document: 'subscription { pairingCanceled { deviceId deviceName error } }', access: []},
  {field: 'channelsChanged', document: 'subscription { channelsChanged { changed invite { channelId channelName ownerPeerId ownerPeerName } cancel { channelId ownerPeerId } } }', access: []},
  {field: 'peersChanged', document: 'subscription { peersChanged }', access: []},
  {field: 'pairingCompleted', document: 'subscription { pairingCompleted { deviceId deviceName ip port deviceType requestId } }', access: []},
  {field: 'downloadsChanged', document: 'subscription { downloadsChanged }', access: []},
  {field: 'prefsChanged', document: 'subscription { prefsChanged }', access: []},
  {field: 'pomodoroAction', document: 'subscription { pomodoroAction { today { date state timeLeftSec totalTimeSec completedCount currentRound isRunning isPaused } completedState } }', access: []},
  {field: 'pomodoroSettingsChanged', document: 'subscription { pomodoroSettingsChanged }', access: []},
  {field: 'imageModelsUpdated', document: 'subscription { imageModelsUpdated { version status downloadProgress errorMessage modelSize modelDir isIndexing totalImages indexedImages } }', access: []},
  {"field": "deviceNameUpdated", "document": "subscription { deviceNameUpdated }", "access": []},
  accessUpdated,
  { field: 'sharesChanged', document: 'subscription { sharesChanged { id name expiresAt } }', access: ['FILES'] },
  { field: 'volumeChanged', document: `subscription { volumeChanged { ...VolumeFragment } } ${volumeFragment}`, access: [] },
  {"field": "screenMirrorState", "document": "subscription { screenMirrorState { running } }", "access": [], "capability": Capability.SCREEN_MIRROR},
  {"field": "screenMirrorVideoCodec", "document": "subscription { screenMirrorVideoCodec { annexB } }", "access": [], "capability": Capability.SCREEN_MIRROR},
  {"field": "screenMirrorAudioGranted", "document": "subscription { screenMirrorAudioGranted }", "access": [], "capability": Capability.SCREEN_MIRROR},
  {"field": "notificationCreated", "document": "subscription { notificationCreated { id onlyOnce isClearable appId appName postedAt silent title body actions replyActions } }", "access": ["NOTIFICATIONS"], "capability": Capability.NOTIFICATIONS},
  {"field": "notificationUpdated", "document": "subscription { notificationUpdated { id onlyOnce isClearable appId appName postedAt silent title body actions replyActions } }", "access": ["NOTIFICATIONS"], "capability": Capability.NOTIFICATIONS},
  {"field": "notificationDeleted", "document": "subscription { notificationDeleted { id onlyOnce isClearable appId appName postedAt silent title body actions replyActions } }", "access": ["NOTIFICATIONS"], "capability": Capability.NOTIFICATIONS},
  {"field": "notificationRefreshed", "document": "subscription { notificationRefreshed }", "access": ["NOTIFICATIONS"], "capability": Capability.NOTIFICATIONS},
  {"field": "messagesCreated", "document": "subscription { messagesCreated { id fromId toId channelId content { ... on ChatMessageContent { __typename text format linkPreviews { url title description image imageWidth imageHeight siteName domain createdAt } items { type attachment { id uri size durationMs width height summary fileName } } } ... on ChatShareContent { __typename shareId urlToken peerInfo { id ip port } name itemCount totalSize expiresAt } } createdAt updatedAt status deliveryResults { peerId peerName error } } }", "access": []},
  {"field": "messagesUpdated", "document": "subscription { messagesUpdated { id fromId toId channelId content { ... on ChatMessageContent { __typename text format linkPreviews { url title description image imageWidth imageHeight siteName domain createdAt } items { type attachment { id uri size durationMs width height summary fileName } } } ... on ChatShareContent { __typename shareId urlToken peerInfo { id ip port } name itemCount totalSize expiresAt } } createdAt updatedAt status deliveryResults { peerId peerName error } } }", "access": []},
  {"field": "messagesDeleted", "document": "subscription { messagesDeleted }", "access": []},
  {"field": "actionFinished", "document": "subscription { actionFinished { confirmationId success } }", "access": []},
  { field: 'audioQueueChanged', document: 'subscription { audioQueueChanged }', access: ['AUDIO'] },
  {"field": "mediaUpdated", "document": "subscription { mediaUpdated { types } }", "access": ["IMAGES", "VIDEOS", "AUDIO", "DOCS", "FILES"]},
  {"field": "fileIndexScanProgressUpdated", "document": "subscription { fileIndexScanProgressUpdated { volumeId indexed pending total state error } }", "access": ["FILES"]},
  {"field": "bookmarksUpdated", "document": "subscription { bookmarksUpdated { id url title faviconPath groupId pinned clickCount lastClickedAt sortOrder createdAt updatedAt } }", "access": []},
  {"field": "feedsFetched", "document": "subscription { feedsFetched { feedId error canceled } }", "access": []},
  {"field": "uploadMergeResult", "document": "subscription { uploadMergeResult { fileId ok value mergedSize error } }", "access": ["FILES"]},
  {"field": "smsChanged", "document": "subscription { smsChanged { uris } }", "access": ["SMS"], "capability": Capability.TELEPHONY},
  {"field": "smsSendResult", "document": "subscription { smsSendResult { requestId success resultCode } }", "access": ["SMS"], "capability": Capability.TELEPHONY},
  clipboardHistoryChanged,
  {"field": "clipboardChanged", "document": "subscription { clipboardChanged { text sensitive time } }", "access": ["CLIPBOARD"], "capability": Capability.CLIPBOARD},
]
