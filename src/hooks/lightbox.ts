import { isImageSource, isVideoSource } from '@/components/lightbox/source'
import { showActionError } from '@/hooks/show-action-error'
import { HttpErrorCode } from '@/lib/api/http-error-code'
import { computed, ref, reactive, watch, onMounted, onBeforeUnmount, type Ref, type VNode } from 'vue'
import { useImage, useMouse, useTouch } from '@/components/lightbox/utils/hooks'
import type { LightboxMove, ISource, IImgState, IImgWrapperState, IStatus, IndexChangeActions } from '@/components/lightbox/types'
import { isSvg, isHeic, fileNameError } from '@/lib/file'
import { ensurePlayableVideoUrl } from '@/lib/video-codec'
import { createNativeResourceOwner, isNativeResourceUrl, type NativeResourceOwner } from '@/hooks/native-resource-url'
import { useTempStore } from '@/stores/temp'
import { storeToRefs } from 'pinia'
import { useMainStore } from '@/stores/main'
import { fileInfoGQL, initLazyQuery, tagRelationsGQL, tagsGQL } from '@/lib/api/query'
import { openModal } from '@/components/modal'
import { useI18n } from 'vue-i18n'
import { mediaRemovalActions, type IItemTagsUpdatedEvent, type IFileDeletedEvent, type IFileRenamedEvent, type ITag, type IMediaItemsActionedEvent } from '@/lib/interfaces'
import emitter from '@/plugins/eventbus'
import { useMediaPlayHistory } from './media-play-history'
import { useRename } from '@/hooks/files'
import { download, downloadWebImage, getFileId, getFileName, getFileUrl, getFileUrlByPath, resolveFileUrlByPath } from '@/lib/api/file'
import { useDeleteMediaItem } from '@/hooks/media'
import { DataType } from '@/lib/data'
import { isLocalMode } from '@/lib/device/local-mode'
import { deleteFilesGQL, initMutation } from '@/lib/api/mutation'
import { waitForFileTask } from '@/lib/api/file-tasks'
import EditValueModal from '@/components/EditValueModal.vue'

export function useLightboxState() {
  const tempStore = useTempStore()
  const { urlTokenKey, app } = storeToRefs(tempStore)
  const { lightboxInfoVisible, imageViewQuality } = storeToRefs(useMainStore())

  const { imgRef, imgState, setImgSize } = useImage()
  const imgIndex = ref(0)
  const current = ref<ISource>()
  const fileInfo = ref<any>(null)
  const video = ref<HTMLVideoElement>()

  const imgWrapperState = reactive<IImgWrapperState>({
    scale: 1,
    lastScale: 1,
    rotateDeg: 0,
    top: 0,
    left: 0,
    lastX: 0,
    lastY: 0,
  })

  const status = reactive({
    loadError: false,
    loading: false,
    dragging: false,
    gesturing: false,
    wheeling: false,
  })

  const imgWrapperStyle = computed(() => {
    return {
      cursor: status.loadError ? 'default' : 'move',
      top: `calc(50% + ${imgWrapperState.top}px)`,
      left: `calc(50% + ${imgWrapperState.left}px)`,
      transition: status.dragging || status.gesturing ? 'none' : '',
      transform: `translate(-50%, -50%) scale(${imgWrapperState.scale}) rotate(${imgWrapperState.rotateDeg}deg)`,
    }
  })

  return {
    tempStore,
    urlTokenKey,
    app,
    lightboxInfoVisible,
    imageViewQuality,
    imgRef,
    imgState,
    setImgSize,
    imgIndex,
    current,
    fileInfo,
    video,
    imgWrapperState,
    status,
    imgWrapperStyle,
  }
}

export function useLightboxQueries(
  activeSource: Readonly<Ref<ISource | undefined>>,
  fileInfo: Ref<any>,
  readOnly: Readonly<Ref<boolean>>,
) {
  const {
    fetch: loadInfo,
  } = initLazyQuery({
    handle: (data: any, error: string, context) => {
      if (context?.meta !== activeSource.value) return
      if (!error && data) {
        fileInfo.value = data.fileInfo
      } else if (error && fileInfo.value?.path !== context?.variables?.path) {
        // Details still describe the previous image and the new request failed: do not keep them.
        fileInfo.value = null
      }
    },
    document: fileInfoGQL,
  })

  const itemTags = ref<{ tagId: string; key: string }[]>([])
  const { fetch: loadItemTags } = initLazyQuery({
    handle: (data: any, error: string, context) => {
      if (context?.meta !== activeSource.value) return
      if (!error && data) {
        itemTags.value = data.tagRelations ?? []
      } else if (error && itemTags.value.some(tag => tag.key !== context?.variables?.keys?.[0])) {
        itemTags.value = []
      }
    },
    document: tagRelationsGQL,
  })

  const tagsMap = reactive(new Map<string, ITag[]>())
  const { fetch: loadTags } = initLazyQuery({
    handle: (data: any, error: string, context) => {
      const source = activeSource.value
      if (!error && data && source?.type && context?.meta === source) {
        tagsMap.set(source.type, data.tags)
      }
    },
    document: tagsGQL,
  })

  function refetchInfo() {
    const source = activeSource.value
    if (!source || readOnly.value) return
    const options = { latest: true, meta: source }
    void loadInfo({ path: source.path }, options)
    if (source.type && source.data?.id) {
      void loadItemTags({ type: source.type, keys: [source.data.id] }, options)
    }
  }

  watch(activeSource, source => {
    if (!source || readOnly.value) {
      fileInfo.value = null
      itemTags.value = []
      return
    }
    // Switching images keeps the previous details and tags visible until the new queries return (no flicker).
    // A source without a tag query never replaces the tags, so clear them here.
    if (!(source.type && source.data?.id)) itemTags.value = []
    if (source.type && !tagsMap.has(source.type)) {
      void loadTags({ type: source.type }, { latest: true, meta: source })
    }
    refetchInfo()
  }, { flush: 'post', immediate: true })

  return { refetchInfo, tagsMap, itemTags }
}

export function useLightboxTransform(
  imgWrapperState: IImgWrapperState,
  imgState: { maxScale: number },
  status: { loadError: boolean; loading: boolean; dragging: boolean; gesturing: boolean; wheeling: boolean },
) {
  const defaultScale = 1.5

  const zoom = (newScale: number) => {
    if (Math.abs(1 - newScale) < 0.05) newScale = 1
    else if (Math.abs(imgState.maxScale - newScale) < 0.05) newScale = imgState.maxScale
    imgWrapperState.lastScale = imgWrapperState.scale
    if (newScale === 1) resize()
    else imgWrapperState.scale = newScale
  }

  const zoomIn = () => {
    const s = imgWrapperState.scale * defaultScale
    if (s < imgState.maxScale * 100) zoom(s)
  }

  const zoomOut = () => {
    const s = imgWrapperState.scale / defaultScale
    if (s > 0.1) zoom(s)
  }

  const rotateLeft = () => { imgWrapperState.rotateDeg -= 90 }
  const rotateRight = () => { imgWrapperState.rotateDeg += 90 }

  const resize = () => {
    imgWrapperState.scale = 1
    imgWrapperState.top = 0
    imgWrapperState.left = 0
  }

  const onDblclick = () => {
    if (imgWrapperState.scale !== imgState.maxScale) {
      imgWrapperState.lastScale = imgWrapperState.scale
      imgWrapperState.scale = imgState.maxScale
    } else {
      imgWrapperState.scale = imgWrapperState.lastScale
    }
  }

  const onWheel = (e: WheelEvent) => {
    if (status.loadError || status.gesturing || status.loading || status.dragging || status.wheeling) return
    status.wheeling = true
    setTimeout(() => { status.wheeling = false }, 80)
    if (e.deltaY < 0) zoomIn()
    else zoomOut()
  }

  return { zoomIn, zoomOut, rotateLeft, rotateRight, resize, onDblclick, onWheel }
}

function usesImagePreview(source: ISource, quality: 'fast' | 'original') {
  return (isHeic(source.name) && !!source.path) || (quality === 'fast' && !isSvg(source.name) && !source.viewOriginImage)
}

// Ask the owning list for the next page this many items before the loaded window ends.
const PREFETCH_AHEAD = 3

export function useLightboxNavigation(
  tempStore: ReturnType<typeof useTempStore>,
  imgIndex: Ref<number>,
  current: Ref<ISource | undefined>,
  imgWrapperState: IImgWrapperState,
  status: { loadError: boolean; loading: boolean; dragging: boolean; gesturing: boolean },
  loop: Ref<boolean>,
  emit: (event: string, ...args: any[]) => void,
  imageViewQuality: Ref<'fast' | 'original'>,
) {
  const resetTransform = () => {
    imgWrapperState.scale = 1
    imgWrapperState.lastScale = 1
    imgWrapperState.rotateDeg = 0
    imgWrapperState.top = 0
    imgWrapperState.left = 0
    status.dragging = false
    status.gesturing = false
  }

  const history = useMediaPlayHistory()
  function unloadVideo({ el }: VNode) {
    const player = el as HTMLVideoElement
    player.removeAttribute('src')
    player.load()
  }
  let element: (HTMLVideoElement & { webkitPresentationMode?: string }) | undefined
  const inPictureInPicture = () => !!element && (document.pictureInPictureElement === element || element.webkitPresentationMode === 'picture-in-picture')
  const videoLoad = ref<{
    key: number
    onLoadedmetadata: (event: Event) => void
    onLeavepictureinpicture: () => void
    onWebkitpresentationmodechanged: () => void
    onVnodeUnmounted: typeof unloadVideo
  }>()
  let retireVideo: (() => void) | undefined
  function stopVideo() {
    retireVideo?.()
    element = undefined
    retireVideo = undefined
    videoLoad.value = undefined
    tempStore.lightbox.miniPlayer = false
  }
  let generation = 0
  let stopPreloadWatch: (() => void) | undefined
  const bindings = new Map<ISource, { owner: NativeResourceOwner; promise: Promise<string>; assigned?: string; preview?: string }>()
  const decodedUrls = new Set<string>()
  const preloads = new Map<string, () => void>()

  const release = (source: ISource) => {
    const binding = bindings.get(source)
    if (!binding) return
    bindings.delete(source)
    void binding.owner.dispose()
    if (binding.assigned && isNativeResourceUrl(binding.assigned)) {
      if (source.src === binding.assigned) source.src = ''
      if (source.playbackUrl === binding.assigned) {
        source.playbackUrl = undefined
        source.transcoded = undefined
      }
    }
  }

  const displayUrl = (source: ISource) => {
    const { path, type } = source
    const feature = type === DataType.IMAGE ? 'IMAGES' : type === DataType.VIDEO ? 'VIDEOS' : undefined
    let url = source.playbackUrl || source.src
    if (!__IS_TAURI__ && feature && source.fileId && !source.trashed && !source.transcoded && path.startsWith('/') &&
        tempStore.urlTokenKey && tempStore.app.access.includes('FILES') && tempStore.app.access.includes(feature)) {
      url = getFileUrlByPath(tempStore.urlTokenKey, path)
      if (source.data?.updatedAt) url += '&v=' + encodeURIComponent(source.data.updatedAt)
    }
    if (!isImageSource(source) || !usesImagePreview(source, imageViewQuality.value)) return url
    if (isNativeResourceUrl(url)) return bindings.get(source)?.preview
    return url + '&size=LG'
  }

  const resolveDisplayUrl = async (source: ISource) => {
    const url = displayUrl(source)
    if (url !== undefined) return url
    const binding = bindings.get(source)!
    const version = source.updatedAt ? '&v=' + encodeURIComponent(source.updatedAt) : ''
    binding.preview = await resolveFileUrlByPath(binding.owner, tempStore.urlTokenKey, source.path, source.size, '&size=LG' + version)
    return binding.preview
  }

  const trimPreloads = () => {
    const retained = new Set([...bindings.keys()].map(displayUrl))
    for (const [url, dispose] of preloads) {
      if (retained.has(url)) continue
      preloads.delete(url)
      decodedUrls.delete(url)
      dispose()
    }
  }

  const retainSources = (sources: Set<ISource>) => {
    for (const source of bindings.keys()) if (!sources.has(source)) release(source)
    trimPreloads()
  }

  const clearResources = () => {
    generation++
    stopVideo()
    stopPreloadWatch?.()
    stopPreloadWatch = undefined
    retainSources(new Set())
    current.value = undefined
  }

  const dismissPreview = () => {
    if (inPictureInPicture() && current.value) {
      stopPreloadWatch?.()
      stopPreloadWatch = undefined
      retainSources(new Set([current.value]))
    } else clearResources()
  }

  const onPresentationChange = () => {
    if (!tempStore.lightbox.visible && !inPictureInPicture()) clearResources()
  }

  const closeDialog = () => {
    dismissPreview()
    tempStore.lightbox.visible = false
    tempStore.lightbox.index = -1
    imgIndex.value = 0
    tempStore.lightbox.onNavigate?.()
  }

  const resolveSource = (source: ISource) => {
    const existing = bindings.get(source)
    if (existing) return existing.promise
    const owner = createNativeResourceOwner()
    const binding = { owner, promise: Promise.resolve(''), assigned: undefined as string | undefined }
    bindings.set(source, binding)
    binding.promise = (async () => {
      if (source.src) {
        if (isNativeResourceUrl(source.src)) owner.retain(source.src)
        return source.src
      }
      const url = await resolveFileUrlByPath(owner, tempStore.urlTokenKey, source.path, source.size, source.updatedAt ? '&v=' + encodeURIComponent(source.updatedAt) : '')
      if (bindings.get(source) !== binding) throw new Error('resource_closed')
      source.src = url
      binding.assigned = url
      return url
    })().catch(error => {
      if (bindings.get(source) === binding) {
        release(source)
        trimPreloads()
        if (tempStore.lightbox.visible) console.warn('Lightbox resource failed', error)
      }
      throw error
    })
    return binding.promise
  }

  const preloadImage = async (source: ISource) => {
    const pending = resolveSource(source)
    try {
      await pending
      if (!bindings.has(source) || !tempStore.lightbox.visible || !source.src) return
      const url = await resolveDisplayUrl(source)
      if (bindings.get(source)?.promise !== pending || url !== displayUrl(source)) return
      if (preloads.has(url)) return
      const img = new Image()
      const dispose = () => { img.onload = null; img.onerror = null; img.removeAttribute('src') }
      preloads.set(url, dispose)
      img.onload = () => {
        const markDecoded = () => { if (preloads.get(url) === dispose) decodedUrls.add(url) }
        if (img.decode) img.decode().then(markDecoded).catch(markDecoded)
        else markDecoded()
      }
      img.src = url
    } catch (error) {
      if (bindings.get(source)?.promise === pending && tempStore.lightbox.visible) console.warn('Lightbox preload failed', error)
    }
  }

  const neighbours = (sources: ISource[], index: number) => {
    const selected = new Set<ISource>()
    if (sources.length < 2) return selected
    for (const offset of [1, -1]) {
      let next = index + offset
      if (loop.value) next = ((next % sources.length) + sources.length) % sources.length
      const source = sources[next]
      if (!source || next === index) continue
      if (isImageSource(source)) selected.add(source)
    }
    return selected
  }

  function schedulePreloads(source: ISource, adjacent: Set<ISource>) {
    stopPreloadWatch?.()
    stopPreloadWatch = undefined
    const preload = () => {
      retainSources(new Set([source, ...adjacent]))
      for (const neighbour of adjacent) void preloadImage(neighbour)
    }
    if (!status.loading || !(isImageSource(source) || isVideoSource(source))) {
      preload()
      return
    }
    // Keep existing neighbour requests warm during a quick swipe, without starting new ones yet.
    retainSources(new Set([source, ...adjacent]))
    if (adjacent.size) {
      stopPreloadWatch = watch(() => status.loading, loading => {
        if (loading) return
        stopPreloadWatch?.()
        stopPreloadWatch = undefined
        if (!status.loadError) preload()
      })
    }
  }

  const changeIndex = async (newIndex: number, actions?: IndexChangeActions) => {
    const sources = tempStore.lightbox.sources
    const source = sources[newIndex]
    if (!source || !tempStore.lightbox.visible) return
    const change = ++generation
    stopVideo()
    stopPreloadWatch?.()
    stopPreloadWatch = undefined
    const active = () => change === generation && tempStore.lightbox.visible && tempStore.lightbox.sources === sources
    const image = isImageSource(source)
    const video = isVideoSource(source)
    let metadata: ((event: Event) => void) | undefined
    if (video) {
      const playbackActive = () => active() || (change === generation && inPictureInPicture())
      let release: (() => void) | undefined
      let resolve!: (video?: HTMLVideoElement) => void
      const ready = new Promise<HTMLVideoElement | undefined>(done => { resolve = done })
      metadata = event => {
        if (!active() || element) return
        element = event.currentTarget as HTMLVideoElement
        resolve(element)
      }
      retireVideo = () => {
        resolve()
        element?.pause()
        release?.()
      }
      const mediaId = source.type === DataType.VIDEO ? source.data?.id : undefined
      const media = mediaId ? { mediaId, type: 'VIDEO' as const, video: source.data } : undefined
      void history.restoreAndPlay(ready, media, playbackActive, () => {
        if (active()) status.loading = false
      }).then(stop => {
        if (playbackActive()) release = stop
        else stop?.()
      }).catch(error => {
        if (!active()) return
        status.loading = false
        status.loadError = true
        emitter.emit('toast', error instanceof Error ? error.message : HttpErrorCode.NetworkError)
      })
    }
    const oldIndex = imgIndex.value
    // Include source resolution and the video codec probe in the loading delay.
    status.loading = !(image && decodedUrls.has(displayUrl(source) ?? ''))
    imgIndex.value = newIndex
    tempStore.lightbox.onNavigate?.(source)
    if (newIndex >= sources.length - PREFETCH_AHEAD) tempStore.lightbox.onLoadMore?.()
    const adjacent = neighbours(sources, newIndex)
    const wanted = new Set([source, ...adjacent])
    if (current.value) wanted.add(current.value)
    retainSources(wanted)
    try {
      await resolveSource(source)
      if (!active()) return
      if (video && source.src && !source.playbackUrl) {
        const { url, transcoded } = await ensurePlayableVideoUrl(source.src, source.isFromChat)
        if (!active()) return
        source.playbackUrl = url
        source.transcoded = transcoded
      }
      status.loadError = false
      current.value = source
      if (metadata) videoLoad.value = {
        key: change,
        onLoadedmetadata: metadata,
        onLeavepictureinpicture: onPresentationChange,
        onWebkitpresentationmodechanged: onPresentationChange,
        onVnodeUnmounted: unloadVideo,
      }
      schedulePreloads(source, adjacent)
      if (oldIndex !== newIndex) {
        if (actions) {
          if (Array.isArray(actions)) actions.forEach(action => emit(action, oldIndex, newIndex))
          else emit(actions, oldIndex, newIndex)
        }
        emit('on-index-change', oldIndex, newIndex)
      }
    } catch (error) {
      if (!active()) return
      stopVideo()
      release(source)
      trimPreloads()
      status.loading = false
      status.loadError = true
      emit('on-error', error)
    }
  }

  const imgSrc = ref<string>()
  const currentUrl = computed(() => current.value && displayUrl(current.value))
  watch([current, currentUrl], async ([source, display], previous, onCleanup) => {
    let active = true
    onCleanup(() => { active = false })
    if (source !== previous[0]) imgSrc.value = undefined
    if (!source || !source.src || !isImageSource(source)) return
    try {
      const url = display ?? await resolveDisplayUrl(source)
      if (active && tempStore.lightbox.sources[imgIndex.value] === source) {
        status.loadError = false
        if (source === previous[0] && imgSrc.value !== url && tempStore.lightbox.visible) {
          status.loading = !decodedUrls.has(url)
          schedulePreloads(source, neighbours(tempStore.lightbox.sources, imgIndex.value))
        }
        imgSrc.value = url
      }
    } catch (error) {
      if (active) {
        status.loading = false
        status.loadError = true
        emit('on-error', error)
      }
    }
  })

  watch(() => [tempStore.lightbox.sources, tempStore.lightbox.index, tempStore.lightbox.visible] as const,
    ([sources, index, visible], previous) => {
      if (!visible) { dismissPreview(); return }
      if (previous && sources !== previous[0]) clearResources()
      // This watcher is deep, so editing a source in place (e.g. storing a moved image's new path)
      // re-runs it. Only react when the list, index or visibility actually changed; otherwise the
      // stale store index would jump the lightbox back after it advanced.
      if (previous && sources === previous[0] && index === previous[1] && visible === previous[2]) return
      if (index >= 0 && index < sources.length) void changeIndex(index)
    }, { immediate: true })
  onBeforeUnmount(clearResources)

  const onNext = () => {
    const total = tempStore.lightbox.sources.length
    if (total == 1) {
      return
    }
    const oldIndex = imgIndex.value
    // At the end of the loaded window, wait for the next page instead of wrapping to the first image.
    if (oldIndex >= total - 1 && tempStore.lightbox.onLoadMore?.()) return
    const newIndex = loop.value ? (oldIndex + 1) % tempStore.lightbox.sources.length : oldIndex + 1
    if (!loop.value && newIndex > total - 1) return
    changeIndex(newIndex, ['on-next', 'on-next-click'])
  }

  const onPrev = () => {
    const total = tempStore.lightbox.sources.length
    if (total == 1) {
      return
    }
    const oldIndex = imgIndex.value
    let newIndex = oldIndex - 1
    if (oldIndex === 0) {
      if (!loop.value) return
      newIndex = total - 1
    }
    changeIndex(newIndex, ['on-prev', 'on-prev-click'])
  }

  function reloadMovedSource(source: ISource, { id, path, bucketId }: LightboxMove) {
    release(source)
    source.path = path
    source.name = getFileName(path)
    Object.assign(source.data, { id, path, bucketId })
    if ('name' in source.data) source.data.name = source.name
    source.fileId = getFileId(tempStore.urlTokenKey, path, id)
    // Local previews must reopen the destination path, even when the media ID is unchanged.
    source.src = !isLocalMode() && source.fileId ? getFileUrl(source.fileId) : ''
    if ('fileId' in source.data) source.data.fileId = source.fileId
    source.playbackUrl = undefined
    source.transcoded = undefined
    if (tempStore.lightbox.sources[imgIndex.value] !== source) return
    if (element) source.data.positionMs = Math.trunc(element.currentTime * 1000)
    return changeIndex(imgIndex.value)
  }

  return { imgSrc, currentUrl, videoLoad, resetTransform, closeDialog, changeIndex, reloadMovedSource, onNext, onPrev }
}

export function useLightboxFileActions(
  current: Ref<ISource | undefined>,
  refetchInfo: () => void,
  isPhone: boolean,
  lightboxInfoVisible: Ref<boolean>,
) {
  const { t } = useI18n()
  const deleteItem = useDeleteMediaItem()
  const { renameItem, renamedPath, renameDone, renameMutation, renameVariables } = useRename(() => {
    refetchInfo()
  })

  function downloadFile() {
    const source = current.value
    if (!source) return
    if (source.imageOrigin === 'web') return downloadWebImage(source.src)
    download(source.src, (source.name || getFileName(source.path)).replace(' ', '-'), source.isFromChat, source.path)
  }

  const { mutate: deleteFiles, onError: onDeleteError } = initMutation({ document: deleteFilesGQL }, showActionError)
  onDeleteError(refetchInfo)

  async function deleteFile(): Promise<boolean> {
    const source = current.value
    if (!source?.data) return false
    const { type, data: item, path } = source
    if (type === DataType.VIDEO || type === DataType.IMAGE) {
      return deleteItem(type, item)
    }
    const receipt = (await deleteFiles({ paths: [path] }))?.data.deleteFiles
    if (!receipt) return false
    try {
      const task = await waitForFileTask(receipt)
      if (!task) return false
      if (task.status === 'ERROR') showActionError(new Error(task.error))
      if (!task.completedPaths.includes(path)) return false
    } catch (error) {
      showActionError(error)
      return false
    }
    emitter.emit('file_deleted', { item })
    return true
  }

  function renameFile() {
    const item = current.value?.data
    if (!item || !current.value?.path) return

    renameItem.value = {
      id: item.id,
      path: current.value.path,
      name: getFileName(current.value.path),
      size: current.value.size || 0,
      isDir: false,
      isSystem: false,
      extension: '',
      fileId: '',
      updatedAt: '',
      createdAt: '',
    }

    openModal(EditValueModal, {
      title: t('rename'),
      placeholder: t('name'),
      value: getFileName(current.value.path),
      validate: fileNameError,
      mutation: renameMutation,
      getVariables: renameVariables,
      done: (newName: string) => {
        if (current.value && renamedPath.value) {
          const oldPath = current.value.path
          const newPath = renamedPath.value
          emitter.emit('file_renamed', { oldPath, newPath, item: { ...current.value.data, path: newPath, name: newName } })
          current.value.path = newPath
          current.value.name = newName
        }
        return renameDone(newName)
      },
    })
  }

  function handleActionSuccess(action: string) {
    if (isPhone && (action === 'trash' || action === 'restore')) {
      lightboxInfoVisible.value = false
    }
  }

  return { downloadFile, deleteFile, renameFile, handleActionSuccess }
}

export function useLightboxEvents(
  tempStore: ReturnType<typeof useTempStore>,
  current: Ref<ISource | undefined>,
  video: Ref<HTMLVideoElement | undefined>,
  status: { loading: boolean; loadError: boolean },
  setImgSize: () => void,
  refetchInfo: () => void,
  closeDialog: () => void,
  onNext: () => void,
  onPrev: () => void,
  changeIndex: (i: number) => void,
  emit: (event: string, ...args: any[]) => void,
  popup: Ref<boolean>,
  fullPreview: Ref<boolean>,
) {
  const onLoad = () => {
    status.loading = false
    if (current.value && isImageSource(current.value)) {
      setImgSize()
    }
  }

  const onError = (e: Event) => {
    status.loading = false
    status.loadError = true
    emit('on-error', e)
  }

  const blurVideo = () => { video.value?.blur() }
  const onPlaying = () => { status.loading = false; blurVideo() }

  const onKeyPress = (e: Event) => {
    if (!fullPreview.value) return
    const evt = e as KeyboardEvent
    if (evt.key === 'Escape') {
      if (popup.value) return
      if (document.querySelector('.vue-modal')) return
      evt.stopPropagation()
      closeDialog()
    } else if (evt.key === 'ArrowLeft') {
      evt.stopPropagation()
      onPrev()
    } else if (evt.key === 'ArrowRight') {
      evt.stopPropagation()
      onNext()
    } else if (evt.key === ' ') {
      const v = video.value
      if (v) {
        evt.preventDefault()
        if (v.paused) {
          void v.play().catch(error => {
            if (video.value === v) emitter.emit('toast', error instanceof Error ? error.message : HttpErrorCode.NetworkError)
          })
        } else v.pause()
      }
    }
  }

  const onWindowResize = () => { setImgSize() }

  // Event bus handlers
  const itemTagsUpdatedHandler = (event: IItemTagsUpdatedEvent) => {
    if (event.item.key === current.value?.data?.id) refetchInfo()
  }

  const removeCurrentSource = (source: ISource, closeAtEnd: boolean) => {
    const { sources } = tempStore.lightbox
    const index = sources.indexOf(source)
    if (index === -1) return
    sources.splice(index, 1)
    if (sources.length === 0 || (closeAtEnd && index === sources.length)) {
      closeDialog()
    } else {
      changeIndex(Math.min(index, sources.length - 1))
    }
  }

  const mediaItemsActionedHandler = (event: IMediaItemsActionedEvent) => {
    const source = current.value
    if (!source?.data || source.type !== event.type || event.query !== `ids:${source.data.id}`) return
    if (mediaRemovalActions.has(event.action)) {
      removeCurrentSource(source, event.action === 'DELETE')
    }
  }

  const fileDeletedHandler = (event: IFileDeletedEvent) => {
    const source = current.value
    if (source && event.item.path === source.path) {
      removeCurrentSource(source, true)
    }
  }

  const fileRenamedHandler = (event: IFileRenamedEvent) => {
    tempStore.lightbox.sources.forEach((source: ISource) => {
      if (source.path === event.oldPath) {
        source.path = event.newPath
        source.name = getFileName(event.newPath)
        if (source.data) {
          source.data.path = event.newPath
          source.data.name = getFileName(event.newPath)
        }
      }
    })
    if (current.value && current.value.path === event.oldPath) {
      current.value.path = event.newPath
      current.value.name = getFileName(event.newPath)
      if (current.value.data) {
        current.value.data.path = event.newPath
        current.value.data.name = getFileName(event.newPath)
      }
    }
  }

  // Lifecycle
  onMounted(() => {
    window.addEventListener('keydown', onKeyPress)
    window.addEventListener('resize', onWindowResize)
    emitter.on('item_tags_updated', itemTagsUpdatedHandler)
    emitter.on('media_items_actioned', mediaItemsActionedHandler)
    emitter.on('file_deleted', fileDeletedHandler)
    emitter.on('file_renamed', fileRenamedHandler)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeyPress)
    window.removeEventListener('resize', onWindowResize)
    emitter.off('item_tags_updated', itemTagsUpdatedHandler)
    emitter.off('media_items_actioned', mediaItemsActionedHandler)
    emitter.off('file_deleted', fileDeletedHandler)
    emitter.off('file_renamed', fileRenamedHandler)
  })

  return { onLoad, onError, onPlaying, blurVideo }
}

export function useLightboxMouseTouch(
  imgWrapperState: IImgWrapperState,
  imgState: IImgState,
  status: IStatus,
  actions: Parameters<typeof useTouch>[3],
) {
  const canMove = (button?: number) => button === 0
  const { onMouseDown, onMouseMove, onMouseUp } = useMouse(imgWrapperState, status, canMove)
  return { onMouseDown, onMouseMove, onMouseUp, ...useTouch(imgState, imgWrapperState, status, actions) }
}
