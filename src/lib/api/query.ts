import { HttpErrorCode } from '@/lib/api/http-error-code'
import { ref, watch, nextTick, getCurrentInstance, onActivated, onDeactivated, onUnmounted, type Ref } from 'vue'
import { GqlError } from './gql-error'
import { gqlFetch, type bindGraphqlClient } from './gql-client'
import {
  chatItemFragment,
  chatChannelFragment,
  smsFragment,
  smsConversationFragment,
  smsConversationWithAddressesFragment,
  contactFragment,
  callFragment,
  imageFragment,
  videoFragment,
  audioFragment,
  fileFragment,
  appFragment,
  cameraControlsFragment,
  audioItemFragment,
  tagFragment,
  noteFragment,
  feedFragment,
  feedEntryFragment,
  packageFragment,
  tagSubFragment,
  notificationFragment,
  clipboardItemFragment,
  deviceInfoFragment,
  deviceStatusFragment,
  bookmarkFragment,
  bookmarkGroupFragment,
  docFragment,
} from './fragments'

// --- Query Wrappers ---

function getErrorMessage(e: any): string {
  return e instanceof GqlError ? e.message : HttpErrorCode.NetworkError
}

function resolveVars(variables: any): Record<string, any> | undefined {
  if (!variables) return undefined
  return typeof variables === 'function' ? variables() : variables
}

export interface InitQueryParams<TResult> {
  request?: ReturnType<typeof bindGraphqlClient>
  handle: (data: TResult, error: string, context?: QueryResponseContext) => void
  /** Static SDL, or a getter re-evaluated on change (e.g. feature-dependent
   *  queries that must wait for the device type to be known). */
  document: string | (() => string)
  variables?: any
  /** When provided and returns false the query is never sent (e.g. phone-only
   *  features on a NAS). Re-checked reactively: fired once it turns true. */
  enabled?: () => boolean
  options?: any
}

export interface QueryFetchOptions {
  force?: boolean
  latest?: boolean
  meta?: unknown
}

export interface QueryResponseContext {
  variables?: Record<string, any>
  requestId: number
  meta?: unknown
}

export function initQuery<TResult = any>(params: InitQueryParams<TResult>) {
  const loading = ref(false)
  const result = ref<TResult>()

  async function execute(vars?: Record<string, any>, fresh = false) {
    if (params.enabled && !params.enabled()) return
    loading.value = true
    try {
      const v = vars ?? resolveVars(params.variables)
      const document = typeof params.document === 'function' ? params.document() : params.document
      const r = await gqlFetch<TResult>(document, v, { fresh })
      if (r.errors?.length) {
        params.handle(r.data, r.errors[0].message)
      } else {
        result.value = r.data
        params.handle(r.data, '')
      }
    } catch (e: any) {
      if (e instanceof GqlError && e.canceled) return
      params.handle(undefined as any, getErrorMessage(e))
    } finally {
      loading.value = false
    }
  }

  execute()

  // Guard watcher so deactivated keep-alive instances don't fire queries
  // when the shared reactive route changes.
  // nextTick defers execution until after KeepAlive lifecycle hooks complete.
  let active = true
  const inst = getCurrentInstance()
  if (inst) {
    onDeactivated(() => { active = false })
    onActivated(() => { active = true })
  }
  if (typeof params.variables === 'function') {
    watch(params.variables, async () => {
      await nextTick()
      if (active) execute()
    }, { deep: true })
  }
  if (typeof params.document === 'function') {
    watch(params.document, async () => {
      await nextTick()
      if (active) execute()
    })
  }
  if (params.enabled) {
    watch(params.enabled, async (now, was) => {
      await nextTick()
      if (active && now && !was) execute()
    })
  }

  return { loading, result, refetch: execute }
}

export function initLazyQuery<TResult = any>(params: InitQueryParams<TResult>) {
  const loading = ref(false)
  const result = ref<TResult>()
  let requestSequence = 0
  let latestSequence = 0
  let activeRegularRequests = 0
  let activeLatestRequest: number | undefined
  let snapshotVersion = 0
  function invalidateSnapshot() {
    snapshotVersion++
    activeRegularRequests = 0
    activeLatestRequest = undefined
    loading.value = false
  }
  const instance = getCurrentInstance()
  if (instance) {
    onDeactivated(invalidateSnapshot)
    onUnmounted(invalidateSnapshot)
  }

  async function doFetch(vars?: Record<string, any>, options: QueryFetchOptions = {}) {
    if (options.force) invalidateSnapshot()
    const version = snapshotVersion
    const requestId = ++requestSequence
    const latestRequestId = options.latest ? ++latestSequence : undefined
    const resolved = vars ?? resolveVars(params.variables)
    const v = resolved ? { ...resolved } : undefined
    const context: QueryResponseContext = { variables: v, requestId, meta: options.meta }
    if (options.latest) activeLatestRequest = requestId
    else activeRegularRequests++
    loading.value = true
    try {
      const document = typeof params.document === 'function' ? params.document() : params.document
      const r = params.request ? await params.request<TResult>(document, v) : options.force
        ? await gqlFetch<TResult>(document, v, { fresh: true })
        : await gqlFetch<TResult>(document, v)
      if (version !== snapshotVersion || (options.latest && latestRequestId !== latestSequence)) return
      if (r.errors?.length) {
        params.handle(r.data, r.errors[0].message, context)
      } else {
        result.value = r.data
        params.handle(r.data, '', context)
      }
    } catch (e: any) {
      if (version !== snapshotVersion || (e instanceof GqlError && e.canceled)) return
      if (!options.latest || latestRequestId === latestSequence) {
        params.handle(undefined as any, getErrorMessage(e), context)
      }
    } finally {
      if (version === snapshotVersion) {
        if (options.latest) {
          if (activeLatestRequest === requestId) activeLatestRequest = undefined
        } else {
          activeRegularRequests--
        }
        loading.value = activeRegularRequests > 0 || activeLatestRequest !== undefined
      }
    }
  }

  return { loading, result, fetch: doFetch }
}

// --- GraphQL Query Definitions ---

export const chatItemsGQL = `
  query ($query: String!, $offset: Int! = 0, $limit: Int! = 200) {
    chatItems(query: $query, offset: $offset, limit: $limit, sortBy: NEWEST_FIRST) {
      ...ChatItemFragment
    }
  }
  ${chatItemFragment}
`

export const chatSearchGQL = `
  query chatSearch($query: String!, $offset: Int!, $limit: Int!, $names: Boolean!) {
    chatItems(query: $query, offset: $offset, limit: $limit, sortBy: NEWEST_FIRST) {
      id fromId toId channelId createdAt
      content {
        __typename
        ... on ChatMessageContent { text items { attachment { fileName } } }
        ... on ChatShareContent { name }
      }
    }
    chatCount(query: $query)
    peers @include(if: $names) { id name }
    chatChannels @include(if: $names) { id name }
  }
`

export const chatItemGQL = `
  query ($id: String!) {
    chatItem(id: $id) {
      ...ChatItemFragment
    }
  }
  ${chatItemFragment}
`

export const peersGQL = `
  query {
    peers {
      id
      name
      ip
      status
      online
      managed
      port
      deviceType
      createdAt
      updatedAt
    }
  }
`

export const chatConversationsGQL = `
  query {
    chatConversations {
      id
      chat { ...ChatItemFragment }
    }
  }
  ${chatItemFragment}
`

export const appFilesGQL = `
  query appFiles($offset: Int!, $limit: Int!) {
    appFiles(query: "", offset: $offset, limit: $limit) {
      id
      size
      mimeType
      fileName
      createdAt
      updatedAt
    }
    appFileCount(query: "")
  }
`

export const tagRelationsGQL = `
  query ($type: DataType!, $keys: [String!]!) {
    tagRelations(type: $type, keys: $keys) {
      tagId
      key
    }
  }
`

export const chatChannelsGQL = `
  query {
    chatChannels {
      ...ChatChannelFragment
    }
  }
${chatChannelFragment}
`

export const fileInfoGQL = `
  query ($path: String!) {
    fileInfo(path: $path) {
      ... on FileInfo {
        path
        updatedAt
        size
      }
      data {
        ... on ImageFileInfo {
          width
          height
          location {
            latitude
            longitude
          }
        }
        ... on VideoFileInfo {
          durationMs
          width
          height
          location {
            latitude
            longitude
          }
        }
        ... on AudioFileInfo {
          durationMs
          location {
            latitude
            longitude
          }
        }
      }
    }
  }
`

export const smsGQL = `
  query sms($offset: Int!, $limit: Int!, $query: String!) {
    sms(query: $query, offset: $offset, limit: $limit) {
      ...SmsFragment
    }
    smsCount(query: $query)
  }
  ${smsFragment}
`

export const simsGQL = `
  query {
    sims {
      id
      label
      number
      subscriptionId
    }
  }
`

export const smsConversationsGQL = `
  query smsConversations($offset: Int!, $limit: Int!, $query: String!) {
    smsConversations(query: $query, offset: $offset, limit: $limit) {
      ...SmsConversationFragment
    }
    smsConversationCount(query: $query)
  }
  ${smsConversationFragment}
`

export const smsConversationsWithAddressesGQL = `
  query smsConversations($offset: Int!, $limit: Int!, $query: String!) {
    smsConversations(query: $query, offset: $offset, limit: $limit) {
      ...SmsConversationWithAddressesFragment
    }
    smsConversationCount(query: $query)
  }
  ${smsConversationWithAddressesFragment}
`

export const contactsGQL = `
  query contacts($offset: Int!, $limit: Int!, $query: String!) {
    contacts(query: $query, offset: $offset, limit: $limit) {
      ...ContactFragment
    }
    contactCount(query: $query)
  }
  ${contactFragment}
`

export { homeStatsGQL, type HomeStatKey } from './home-stats'

export const contactSourcesGQL = `
  query {
    contactSources {
      name
      type
    }
  }
`

export const callsGQL = `
  query calls($offset: Int!, $limit: Int!, $query: String!) {
    calls(query: $query, offset: $offset, limit: $limit) {
      ...CallFragment
    }
    callCount(query: $query)
  }
  ${callFragment}
`

export const imagesGQL = `
  query images($offset: Int!, $limit: Int!, $query: String!, $sortBy: ImageSortBy!, $skipCount: Boolean! = false) {
    images(query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      ...ImageFragment
    }
    imageCount(query: $query) @skip(if: $skipCount)
  }
  ${imageFragment}
`

export const imageSearchStatusGQL = `
  query {
    imageSearchStatus {
      status
      downloadProgress
      errorMessage
      modelSize
      modelDir
      isIndexing
      totalImages
      indexedImages
    }
  }
`

export const fileIndexScanProgressGQL = `
  query($volumeId: ID) {
    fileIndexScanProgress(volumeId: $volumeId) { volumeId
      indexed
      pending
      total
      state
      error
    }
  }
`

export const videosGQL = `
  query videos($offset: Int!, $limit: Int!, $query: String!, $sortBy: VideoSortBy!, $skipCount: Boolean! = false) {
    videos(query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      ...VideoFragment
    }
    videoCount(query: $query) @skip(if: $skipCount)
  }
  ${videoFragment}
`

export const audiosGQL = `
  query audios($offset: Int!, $limit: Int!, $query: String!, $sortBy: AudioSortBy!, $skipCount: Boolean! = false) {
    items: audios(query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      ...AudioFragment
    }
    total: audioCount(query: $query) @skip(if: $skipCount)
  }
  ${audioFragment}
`

export const filesGQL = `
  query files($root: String!, $offset: Int!, $limit: Int!, $query: String!, $sortBy: FileSortBy!) {
    files(root: $root, query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      ...FileFragment
    }
  }
  ${fileFragment}
`

export const directoryEntriesGQL = `
  query directoryEntries($root: String!, $offset: Int!, $limit: Int!, $query: String!, $sortBy: FileSortBy!) {
    files(root: $root, query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      path
      isDir
      isSystem
    }
  }
`

export const recentFilesGQL = `
  query recentFiles {
    recentFiles {
      ...FileFragment
    }
  }
  ${fileFragment}
`

export const disksGQL = `
  query {
    disks {
      id
      name
      path
      sizeBytes
      removable
      model
    }
  }
`

export const shareGQL = `
  query share($id: ID!) {
    share(id: $id) {
      id name expiresAt url readOnly password
      data { virtualPath realPath isDir }
    }
  }
`

export const favoriteFoldersGQL = `
  query {
    favoriteFolders {
      rootPath
      fullPath
      alias
    }
  }
`

export const appGQL = `
  query {
    app {
      ...AppFragment
    }
  }
  ${appFragment}
`

export const mediaPlayHistoryGQL = `
  query mediaPlayHistory($query: String!, $offset: Int!, $limit: Int!) {
    mediaPlayHistory(query: $query, offset: $offset, limit: $limit) {
      mediaId
      positionMs
    }
  }
`

export const audioLyricsByPathGQL = `
  query audioLyricsByPath($path: String!) {
    audioLyricsByPath(path: $path)
  }
`

export const audioDiscoverGQL = `
  query audioDiscover {
    audioArtists { name samplePath }
    mediaPlayHistory(query: "type:AUDIO play_count:>0", offset: 0, limit: 8) {
      media { ... on Audio { ...AudioFragment tags { ...TagFragment } } }
    }
    audioPlaylists { id name itemCount coverCandidatePaths }
  }
  ${audioFragment}
  ${tagFragment}
`

export const audioPlaylistMembersGQL = `
  query audioPlaylistMembers($id: ID!, $offset: Int!, $limit: Int!) {
    audioPlaylist(id: $id) { name itemCount }
    items: audioPlaylistItems(id: $id, query: "", offset: $offset, limit: $limit, sortBy: TITLE_ASC) { mediaId }
  }
`

export const audioQueueGQL = `
  query audioQueue($offset: Int!, $limit: Int!, $includeIds: Boolean!) {
    items: audioQueueItems(query: "", offset: $offset, limit: $limit) {
      ...AudioItemFragment
    }
    queuedIds: audioQueueItems(query: "", offset: 0, limit: 2147483647) @include(if: $includeIds) { mediaId }
    playback: audioPlayback {
      mediaId
      path
    }
    prefs(keys: ["audio_play_mode"])
  }
  ${audioItemFragment}
`

export const tagsGQL = `
  query tags($type: DataType!) {
    tags(type: $type) {
      ...TagFragment
    }
  }
  ${tagFragment}
`

export const mediaBucketsGQL = `
  query mediaBuckets($type: MediaDataType!) {
    mediaBuckets(type: $type) {
      id
      name
      itemCount
      coverItems { path updatedAt thumbHash }
    }
  }
`

export const notesGQL = `
  query notes($offset: Int!, $limit: Int!, $query: String!) {
    notes(query: $query, offset: $offset, limit: $limit) {
      id
      title
      deletedAt
      createdAt
      updatedAt
      tags {
        ...TagSubFragment
      }
    }
    noteCount(query: $query)
  }
  ${tagSubFragment}
`

export const noteGQL = `
  query note($id: ID!) {
    note(id: $id) {
      ...NoteFragment
    }
  }
  ${noteFragment}
`

export const feedsGQL = `
  query {
    feeds {
      ...FeedFragment
    }
  }
  ${feedFragment}
`

export const feedEntriesGQL = `
  query feedEntries($offset: Int!, $limit: Int!, $query: String!) {
    items: feedEntries(query: $query, offset: $offset, limit: $limit) {
      id
      title
      url
      image
      author
      feedId
      publishedAt
      createdAt
      updatedAt
      tags {
        ...TagSubFragment
      }
    }
    total: feedEntryCount(query: $query)
  }
  ${tagSubFragment}
`

export const feedsTagsGQL = `
  query feedsTags($type: DataType!) {
    tags(type: $type) {
      ...TagFragment
    }
    feeds {
      ...FeedFragment
    }
  }
  ${feedFragment}
  ${tagFragment}
`

export const bucketsTagsGQL = `
  query bucketsTags($type: MediaDataType!, $tagType: DataType!) {
    tags(type: $tagType) {
      ...TagFragment
    }
    mediaBuckets(type: $type) {
      id
      name
      itemCount
      coverItems { path updatedAt thumbHash }
    }
  }
  ${tagFragment}
`

export const feedEntryGQL = `
  query feedEntry($id: ID!) {
    feedEntry(id: $id) {
      ...FeedEntryFragment
      feed {
        ...FeedFragment
      }
    }
  }
  ${feedFragment}
  ${feedEntryFragment}
`

export const imageCountGQL = `
  query imageCount($query: String!) {
    total: imageCount(query: $query)
    trash: imageCount(query: "trash:true")
  }
`

export const audioCountGQL = `
  query audioCount($query: String!) {
    total: audioCount(query: $query)
    trash: audioCount(query: "trash:true")
  }
`

export const docsGQL = `
  query docs($offset: Int!, $limit: Int!, $query: String!, $sortBy: DocSortBy!, $skipCount: Boolean! = false) {
    items: docs(query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      ...DocFragment
    }
    total: docCount(query: $query) @skip(if: $skipCount)
  }
  ${docFragment}
`

export const docCountGQL = `
  query docCount($query: String!) {
    total: docCount(query: $query)
    trash: docCount(query: "trash:true")
    extGroups: docExtGroups {
      ext
      count
    }
  }
`

export const videoCountGQL = `
  query videoCount($query: String!) {
    total: videoCount(query: $query)
    trash: videoCount(query: "trash:true")
  }
`

export const packageCountGQL = `
  query {
    total: packageCount(query: "")
    system: packageCount(query: "type:SYSTEM")
  }
`

export const feedEntryCountGQL = `
  query {
    total: feedEntryCount(query: "")
    today: feedEntryCount(query: "today:true")
    feedEntryCounts {
      feedId
      count
    }
  }
`

export const contactCountGQL = `
  query {
    total: contactCount(query: "")
  }
`

export const callCountGQL = `
  query {
    total: callCount(query: "")
    incoming: callCount(query: "type:INCOMING")
    outgoing: callCount(query: "type:OUTGOING")
    missed: callCount(query: "type:MISSED")
  }
`

export const smsCountGQL = `
  query {
    trash: smsCount(query: "trash:true")
    smsBoxCounts {
      total
      inbox
      sent
      drafts
    }
  }
`

export const archivedSmsConversationsGQL = `
  query {
    archivedSmsConversations(query: "", offset: 0, limit: 200) {
      ...SmsConversationFragment
    }
  }
  ${smsConversationFragment}
`

export const archivedSmsConversationsWithAddressesGQL = `
  query {
    archivedSmsConversations(query: "", offset: 0, limit: 200) {
      ...SmsConversationWithAddressesFragment
    }
  }
  ${smsConversationWithAddressesFragment}
`

export const noteCountGQL = `
  query {
    total: noteCount(query: "")
    trash: noteCount(query: "trash:true")
  }
`

export const packagesGQL = `
  query packages($offset: Int!, $limit: Int!, $query: String!, $sortBy: FileSortBy!) {
    packages(query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      ...PackageFragment
    }
    packageCount(query: $query)
  }
  ${packageFragment}
`

export const packageStatusesGQL = `
  query packageStatuses($ids: [ID!]!) {
    packageStatuses(ids: $ids) {
      id
      exists
      updatedAt
    }
  }
`

export const isScreenMirroringGQL = `
  query {
    isScreenMirroring
    screenMirrorControlEnabled
    screenMirrorQuality {
      mode
      resolution
    }
  }
`

export const screenMirrorVideoCodecGQL = `
  query {
    screenMirrorVideoCodec {
      annexB
    }
  }
`

export const screenMirrorControlEnabledGQL = `
  query {
    screenMirrorControlEnabled
  }
`

export const screenMirrorQualityGQL = `
  query {
    screenMirrorQuality {
      mode
    }
  }
`

export const requestScreenMirrorKeyFrameGQL = `
  mutation {
    requestScreenMirrorKeyFrame
  }
`

export const notificationsGQL = `
  query {
    notifications(query: "", offset: 0, limit: 200) {
      ...NotificationFragment
    }
  }
  ${notificationFragment}
`

export const clipboardItemsGQL = `
  query clipboardItems($offset: Int!, $limit: Int!, $query: String!) {
    clipboardItems(query: $query, offset: $offset, limit: $limit) {
      ...ClipboardItemFragment
    }
    clipboardItemCount(query: $query)
  }
  ${clipboardItemFragment}
`

export const deviceInfoGQL = `
  query {
    deviceInfo {
      ...DeviceInfoFragment
    }
    deviceStatus {
      ...DeviceStatusFragment
    }
  }
  ${deviceInfoFragment}
  ${deviceStatusFragment}
`

export const deviceStatusGQL = `
  query {
    deviceStatus {
      batteryLevel
      charging
    }
  }
`

export const appLogsGQL = `
  query AppLogs($offset: Int!, $limit: Int!) {
    appLogs(query: "", offset: $offset, limit: $limit)
  }
`

export const appLogPathGQL = `
  query {
    appLogPath
  }
`

export const dbPathGQL = `
  query {
    dbPath
  }
`

export const uploadedChunksGQL = `
  query uploadedChunks($fileId: String!) {
    uploadedChunks(fileId: $fileId) { index sizeBytes }
  }
`

export const mergeStatusGQL = `
  query mergeStatus($fileId: String!) {
    mergeStatus(fileId: $fileId) {
      status
      value
      mergedSize
      error
    }
  }
`

export const pomodoroSettingsGQL = `
  query {
    pomodoroSettings {
      workDurationMin
      shortBreakDurationMin
      longBreakDurationMin
      pomodorosBeforeLongBreak
      showNotification
      playSoundOnComplete
    }
  }
`

export const pomodoroTodayAndSettingsGQL = `
  query {
    pomodoroToday {
      date
      completedCount
      currentRound
      timeLeftSec
      totalTimeSec
      isRunning
      isPaused
      state
    }
    pomodoroSettings {
      workDurationMin
      shortBreakDurationMin
      longBreakDurationMin
      pomodorosBeforeLongBreak
      showNotification
      playSoundOnComplete
    }
  }
`

export const prefsGQL = `
  query {
    prefs
  }
`

export const dbTablesGQL = `
  query {
    dbTables {
      name
      createSql
      columns {
        name
        dataType
        notNull
        defaultValue
        primaryKey
      }
    }
  }
`

export const dbTableRowCountGQL = `
  query DbTableRowCount($table: String!) {
    dbTableRowCount(table: $table)
  }
`

export const dbTableRowsGQL = `
  query DbTableRows($table: String!, $offset: Int!, $limit: Int!) {
    dbTableRows(table: $table, offset: $offset, limit: $limit)
  }
`

export const bookmarksGQL = `
  query {
    bookmarks {
      ...BookmarkFragment
    }
    bookmarkGroups {
      ...BookmarkGroupFragment
    }
  }
  ${bookmarkFragment}
  ${bookmarkGroupFragment}
`

export const isDiscoveringGQL = `
  query {
    isDiscovering
  }
`

export const appUpdateGQL = `
  query appUpdate {
    appUpdate { currentVersion latestVersion hasUpdate url releaseName publishedAt }
  }
`

export const nearbyDevicesGQL = `
  query NearbyDevices {
    nearbyDevices { signaturePublicKey id name ips bestIp port deviceType version platform lastSeen status discoveryMethods remoteAccess }
    isDiscovering
  }
`

export const indexedFilesGQL = `
  query indexedFiles($query: String!, $offset: Int!, $limit: Int!, $sortBy: FileSortBy!) {
    files: indexedFiles(query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) { ...FileFragment }
    count: indexedFileCount(query: $query)
  }
  ${fileFragment}
`

export const fileSearchResultsGQL = `
  subscription fileSearchResults($root: String!, $query: String!, $offset: Int!, $limit: Int!, $sortBy: FileSortBy!) {
    fileSearchResults(root: $root, query: $query, offset: $offset, limit: $limit, sortBy: $sortBy) {
      items { ...FileFragment }
      count
      offset
      complete
    }
  }
  ${fileFragment}
`

export const exportFeedsGQL = `
  query exportFeeds {
    exportFeeds
  }
`

export const exportNotesGQL = `
  query exportNotes($query: String!) {
    exportNotes(query: $query)
  }
`

export const trashedFileCountGQL = `
  query trashedFileCount {
    trashedFileCount(query: "")
  }
`

export const trashedFilesGQL = `
  query trashedFiles($offset: Int!, $limit: Int!) {
    trashedFiles(query: "", offset: $offset, limit: $limit) {
      name path size updatedAt isDir childCount
    }
  }
`

export const hardwareTargetGQL = `
  query hardwareTarget {
    app { capabilities access }
  }
`

export const cameraControlsGQL = `
  query cameraControls($id: ID!) {
    cameraControls(id: $id) { ...CameraControlsFragment }
  }
  ${cameraControlsFragment}
`

export const hardwareSessionsGQL = `
  query hardwareSessions {
    hardwareSessions { id peerId type status closeReason }
  }
`
