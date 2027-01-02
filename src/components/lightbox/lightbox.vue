<template>
  <Teleport to="body">
    <div v-if="tempStore.lightbox.visible || videoLoad" v-show="tempStore.lightbox.visible" :class="{ lightbox: fullPreview, 'mini-player': miniPlayer }">
      <div class="layout" :class="{ immersive, 'image-preview': imagePreview, compact }">
        <div v-if="miniPlayer" class="mini-controls">
          <v-icon-button v-tooltip="$t('return_to_preview')" :aria-label="$t('return_to_preview')" @click="tempStore.lightbox.miniPlayer = false">
            <i-lucide-maximize />
          </v-icon-button>
          <v-icon-button v-tooltip="$t('close')" :aria-label="$t('close')" @click="closeDialog">
            <i-material-symbols:close-rounded />
          </v-icon-button>
        </div>
        <LightboxHeader
          v-else
          v-show="!immersive"
          :current="current"
          :popup="popup"
          :compact="compact"
          :position="multiple ? (imgIndex + 1) + ' / ' + sources.length : undefined"
          :read-only="readOnly"
          :transcoded="current?.transcoded"
          :info-visible="lightboxInfoVisible"
          @close="closeDialog"
          @download="downloadFile"
          @minimize="tempStore.lightbox.miniPlayer = true"
          @zoom-in="zoomIn"
          @zoom-out="zoomOut"
          @resize="resize"
          @rotate-left="rotateLeft"
          @rotate-right="rotateRight"
          @toggle-info="lightboxInfoVisible = !lightboxInfoVisible"
          @open-in-window="onOpenInWindow"
          @edit-image="onEditImage"
        />
        <div v-if="showLoading" class="loading" aria-hidden="true" />
        <section ref="previewContent" class="content" v-on="touchHandlers" @wheel="imagePreview && onWheel($event)" @click.self="onBackdropClick">
          <button v-if="showArrows && (loop || imgIndex > 0)" type="button" class="btn-prev" :aria-label="$t('a11y.previous_item')" @keydown.space.stop @keydown.enter.stop @touchstart.stop @click="onPrev">
            <i-material-symbols:chevron-left-rounded />
          </button>
          <button v-if="showArrows && (loop || imgIndex < sources.length - 1)" type="button" class="btn-next" :aria-label="$t('a11y.next_item')" @keydown.space.stop @keydown.enter.stop @touchstart.stop @click="onNext">
            <i-material-symbols:chevron-right-rounded />
          </button>
          <div v-if="status.loadError" class="v-on-error">
            {{ $t('load_failed', { name: current?.name }) }}
          </div>
          <div
            v-for="frame in mediaFrames"
            v-show="frame === visibleMedia || frame === outgoingMedia?.frame"
            :key="frame.key"
            class="media-layer"
            :class="{ 'is-current': frame === visibleMedia, 'is-entering': frame === visibleMedia && outgoingMedia }"
            :aria-hidden="frame === visibleMedia ? undefined : true"
            @animationend.self="finishFade(frame)"
          >
            <div
              v-if="frame.kind === 'image'"
              class="v-img-wrapper"
              :class="{ sideways: frame === outgoingMedia?.frame ? outgoingMedia.sideways : imgWrapperState.rotateDeg % 180 !== 0 }"
              :style="frame === outgoingMedia?.frame ? outgoingMedia.style : imgWrapperStyle"
            >
              <img
                draggable="false"
                class="v-img"
                :alt="frame.source.name || $t('md_image')"
                :style="isSvg(frame.source.name) ? 'min-width: ' + (frame === outgoingMedia?.frame ? outgoingMedia.width : imgState.width) + 'px;' : ''"
                :src="frame.url"
                @mousedown="onMouseDown"
                @mouseup="onMouseUp"
                @mousemove="onMouseMove"
                @load="onImageLoad(frame, $event)"
                @error="frame === requestedMedia && onError($event)"
                @dblclick="onDblclick"
                @dragstart.prevent
              />
            </div>
            <div v-else class="v-video-wrapper">
              <canvas v-show="frame.frozen" aria-hidden="true" />
              <video
                v-if="!frame.frozen"
                v-bind="frame.playback"
                :ref="element => setVideoRef(frame, element)"
                controls
                playsinline
                :tabindex="frame === visibleMedia ? undefined : -1"
                :src="frame.url"
                @resize="sizeVideo"
                @error="frame === requestedMedia && onError($event)"
                @loadeddata="onVideoReady(frame)"
                @playing="onVideoReady(frame, true)"
                @pause="frame === requestedMedia && blurVideo()"
                @volumechange="frame === requestedMedia && blurVideo()"
              />
            </div>
          </div>
        </section>
        <div v-if="!miniPlayer" class="preview-footer">
          <LightboxThumbnails
            v-if="fullPreview && multiple"
            v-show="!immersive"
            :sources="sources"
            :index="imgIndex"
            :ready="!!current && !status.loading"
            @select="changeIndex"
          />
          <div id="lightbox-tools" />
        </div>
        
        <!-- Desktop info panel -->
        <LightboxInfo
          v-if="!miniPlayer && current && lightboxInfoVisible && !isPhone && !isTablet"
          :current="current"
          :file-info="fileInfo"
          :url-token-key="urlTokenKey ? urlTokenKey.toString() : ''"
          :app-dir="app.appDir"
          :tags-map="tagsMap"
          :item-tags="itemTags"
          :read-only="readOnly"
          :image-quality="imageViewQuality"
          :delete-file="deleteFile"
          @update:image-quality="imageViewQuality = $event"
          @rename-file="renameFile"
          @refetch-info="refetchInfo"
          @moved="onMovedToFolder"
        />
      </div>
      
      <!-- Mobile info bottom sheet -->
      <BottomSheet v-if="!miniPlayer && current && (isPhone || isTablet)" v-model="lightboxInfoVisible" :title="$t('info')" show-footer>
        <LightboxQualityDropdown
          v-if="isImageSource(current) && !current.imageOrigin"
          :model-value="imageViewQuality"
          class="sheet-quality"
          @update:model-value="imageViewQuality = $event"
        />

        <!-- File Details Section -->
        <LightboxFileDetails
          :current="current"
          :file-info="fileInfo"
          :app-dir="app.appDir"
        />

        <LightboxMoveToFolders
          v-if="showMoveToFolders" :key="current.type"
          :current="current"
          @moved="onMovedToFolder"
        />
        
        <!-- File Tags Section -->
        <LightboxFileTags 
          :current="current" 
          :tags-map="tagsMap"
          :item-tags="itemTags"
        />
        
        <!-- Action Buttons in Footer -->
        <template #footer>
          <LightboxFileActionButtons
            :current="current"
            :read-only="readOnly"
            :delete-file="deleteFile"
            @rename-file="renameFile"
            @action-success="handleActionSuccess"
          />
        </template>
      </BottomSheet>
    </div>
  </Teleport>
</template>
<script setup lang="ts">
import { isImageSource, isVideoSource } from './source'
import { isTrashedMediaPath } from '@/lib/media/trash-path'
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowReactive, shallowRef, toRef, unref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import { createNativeResourceOwner, isNativeResourceUrl, type NativeResourceOwner } from '@/hooks/native-resource-url'
import { isSvg } from '@/lib/file'
import { openMediaInWindow, openImageEditor } from '@/lib/api/tauri-window'
import {
  useLightboxState,
  useLightboxQueries,
  useLightboxTransform,
  useLightboxNavigation,
  useLightboxFileActions,
  useLightboxEvents,
  useLightboxMouseTouch,
} from '@/hooks/lightbox'
import LightboxMoveToFolders from './LightboxMoveToFolders.vue'
import { DataType } from '@/lib/data'
import type { ISource, LightboxMove } from './types'

const props = defineProps({
  loop: { type: Boolean, default: true },
  popup: { type: Boolean, default: false },
})

const emit = defineEmits(['on-error', 'on-prev', 'on-next', 'on-prev-click', 'on-next-click', 'on-index-change'])

const { t } = useI18n()
const isPhone = inject('isPhone') as boolean
const isTablet = inject('isTablet') as boolean

const {
  tempStore, urlTokenKey, app, lightboxInfoVisible, imageViewQuality,
  imgRef, imgState, setImgSize, imgIndex,
  current, fileInfo, video,
  imgWrapperState, status, imgWrapperStyle,
} = useLightboxState()

const { zoomIn, zoomOut, rotateLeft, rotateRight, resize, onDblclick, onWheel } =
  useLightboxTransform(imgWrapperState, imgState, status)

const { imgSrc, currentUrl, videoLoad, resetTransform, closeDialog, changeIndex, reloadMovedSource, onNext, onPrev } =
  useLightboxNavigation(tempStore, imgIndex, current, imgWrapperState, status, toRef(props, 'loop'), emit as (event: string, ...args: any[]) => void, imageViewQuality)

const miniPlayer = computed(() => tempStore.lightbox.miniPlayer)
const fullPreview = computed(() => tempStore.lightbox.visible && !miniPlayer.value)

const sources = computed(() => tempStore.lightbox.sources)
const multiple = computed(() => sources.value.length > 1)
const imagePreview = computed(() => isImageSource(current.value))
const compact = computed(() => !__IS_TAURI__ && !props.popup && unref(isPhone))
const immersive = ref(false)
const showArrows = computed(() => fullPreview.value && multiple.value && !compact.value && !immersive.value)

const readOnly = computed(() => tempStore.lightbox.readOnly)
const detailSource = computed(() => {
  const source = current.value
  if (!source || !tempStore.lightbox.visible) return undefined
  if (isVideoSource(source) && (!lightboxInfoVisible.value || miniPlayer.value)) return undefined
  return source
})
const { refetchInfo, tagsMap, itemTags } = useLightboxQueries(detailSource, fileInfo, readOnly)

const showMoveToFolders = computed(
  () => !readOnly.value && (current.value?.type === DataType.IMAGE || current.value?.type === DataType.VIDEO) && !isTrashedMediaPath(current.value.path),
)

const { downloadFile, deleteFile, renameFile, handleActionSuccess } =
  useLightboxFileActions(current, refetchInfo, isPhone, lightboxInfoVisible)

const { onLoad, onError, onPlaying, blurVideo } =
  useLightboxEvents(tempStore, current, video, status, setImgSize, refetchInfo, closeDialog, onNext, onPrev, changeIndex, emit as (event: string, ...args: any[]) => void, toRef(props, 'popup'), fullPreview)

interface MediaFrameBase {
  key: number
  url: string
  source: ISource
}

type Playback = NonNullable<typeof videoLoad.value>
type MediaFrame = MediaFrameBase & ({ kind: 'image' } | { kind: 'video'; playback: Playback; frozen?: boolean })

const previewContent = useTemplateRef('previewContent')
watch(previewContent, (section, _, onCleanup) => {
  if (!section || typeof CSS === 'undefined' || CSS.supports('width', '1cqw')) return
  const observer = new ResizeObserver(([{ contentRect }]) => {
    section.style.setProperty('--preview-width', contentRect.width + 'px')
    section.style.setProperty('--preview-height', contentRect.height + 'px')
  })
  observer.observe(section)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

const fadeDuration = 140
let frameKey = 0
const outgoingMedia = shallowRef<{
  frame: MediaFrame
  owner?: NativeResourceOwner
  sideways: boolean
  style: typeof imgWrapperStyle.value
  width: number
}>()
let fadeTimeout: ReturnType<typeof setTimeout> | undefined
let pendingMedia: { frame: MediaFrame; image?: HTMLImageElement } | undefined
const visibleMedia = shallowRef<MediaFrame>()
let visibleOwner: NativeResourceOwner | undefined

const requestedMedia = computed<MediaFrame | undefined>(previous => {
  const source = current.value
  if (!source || status.loadError) return undefined
  const playback = videoLoad.value
  if (playback && isVideoSource(source) && currentUrl.value) {
    if (previous?.kind === 'video' && previous.playback === playback) return previous
    return shallowReactive({ key: ++frameKey, url: currentUrl.value, source, kind: 'video' as const, playback })
  }
  const url = imgSrc.value
  if (!tempStore.lightbox.visible || !imagePreview.value || source !== sources.value[imgIndex.value] || !url) return undefined
  const shown = visibleMedia.value
  if (shown?.kind === 'image' && shown.source === source && shown.url === url) return shown
  if (previous?.kind === 'image' && previous.source === source && previous.url === url) return previous
  return { key: ++frameKey, url, source, kind: 'image' }
})
const showLoading = computed(() => {
  const source = sources.value[imgIndex.value]
  return !status.loadError && !!source && (isImageSource(source) || isVideoSource(source)) &&
    (visibleMedia.value?.source !== source || status.loading || (!!requestedMedia.value && requestedMedia.value !== visibleMedia.value))
})
const mediaFrames = computed(() => {
  const frames: MediaFrame[] = []
  if (outgoingMedia.value) frames.push(outgoingMedia.value.frame)
  if (visibleMedia.value) frames.push(visibleMedia.value)
  const request = requestedMedia.value
  // Wait for one of the two players to leave before mounting another decoder.
  if (request?.kind === 'video' && frames.length === 2 && frames.every(frame => frame.kind === 'video')) return frames
  if (request && !frames.includes(request)) frames.push(request)
  return frames
})

function clearOutgoingMedia() {
  clearTimeout(fadeTimeout)
  void outgoingMedia.value?.owner?.dispose()
  outgoingMedia.value = undefined
}

function finishFade(frame: MediaFrame) {
  if (frame !== visibleMedia.value || !outgoingMedia.value) return
  const next = pendingMedia
  pendingMedia = undefined
  clearOutgoingMedia()
  if (next) displayMedia(next.frame, next.image)
}

function clearVisibleMedia() {
  pendingMedia = undefined
  clearOutgoingMedia()
  visibleMedia.value = undefined
  imgRef.value = undefined
  void visibleOwner?.dispose()
  visibleOwner = undefined
}

watch([current, () => status.loadError, () => tempStore.lightbox.visible], ([source, failed, visible]) => {
  if (!visible || failed || !source || (!isImageSource(source) && !isVideoSource(source))) clearVisibleMedia()
})
watch(sources, clearVisibleMedia)
watch(currentUrl, url => {
  const frame = requestedMedia.value
  if (frame?.kind === 'video' && url) frame.url = url
})
watch(requestedMedia, (frame, previous) => {
  // Keep only the last frame. Unmounting the player cancels its HTTP range
  // request before the replacement has to compete for bandwidth.
  if (previous?.kind === 'video' && previous === visibleMedia.value && video.value) {
    const player = video.value
    const still = player.previousElementSibling as HTMLCanvasElement
    if (player.videoWidth && player.videoHeight) {
      still.width = player.videoWidth
      still.height = player.videoHeight
      still.style.setProperty('--ratio', String(still.width / still.height))
      still.getContext('2d')?.drawImage(player, 0, 0)
    }
    previous.frozen = true
  }
  if (pendingMedia?.frame !== frame) pendingMedia = undefined
  if (frame?.kind !== 'video') video.value = undefined
  if (frame && frame === visibleMedia.value) status.loading = false
})
// Some browsers omit loadeddata in data-saving mode. Expose the paused controls when autoplay is blocked.
watch([requestedMedia, () => status.loading], ([frame, loading]) => {
  if (frame?.kind === 'video' && !loading) mediaReady(frame)
})
onBeforeUnmount(clearVisibleMedia)

function setVideoRef(frame: MediaFrame, element: unknown) {
  if (frame === requestedMedia.value) video.value = (element as HTMLVideoElement | null) ?? undefined
}

async function onImageLoad(frame: MediaFrame, event: Event) {
  if (frame !== requestedMedia.value || frame === visibleMedia.value) return
  const image = event.currentTarget as HTMLImageElement
  try {
    await image.decode?.()
  } catch {
    // The load event already succeeded, including for formats without decode support.
  }
  mediaReady(frame, image)
}

function onVideoReady(frame: MediaFrame, playing = false) {
  if (frame !== requestedMedia.value) return
  if (playing) onPlaying()
  mediaReady(frame)
}

function mediaReady(frame: MediaFrame, image?: HTMLImageElement) {
  if (frame !== requestedMedia.value || frame === visibleMedia.value || !tempStore.lightbox.visible) return
  if (outgoingMedia.value) pendingMedia = { frame, image }
  else displayMedia(frame, image)
}

async function displayMedia(frame: MediaFrame, image?: HTMLImageElement) {
  const previous = visibleMedia.value
  if (frame !== requestedMedia.value || frame === previous) return

  // Keep a native file alive after navigation releases its own binding.
  const owner = isNativeResourceUrl(frame.url) ? createNativeResourceOwner() : undefined
  owner?.retain(frame.url)
  const changedSource = frame.source !== previous?.source
  if (previous && (changedSource || frame.kind === 'video')) {
    outgoingMedia.value = {
      frame: previous,
      owner: visibleOwner,
      sideways: imgWrapperState.rotateDeg % 180 !== 0,
      style: { ...imgWrapperStyle.value, transition: 'none' },
      width: imgState.width,
    }
    fadeTimeout = setTimeout(() => finishFade(frame), fadeDuration + 60)
  } else {
    void visibleOwner?.dispose()
  }
  if (changedSource) resetTransform()
  visibleOwner = owner
  visibleMedia.value = frame
  imgRef.value = image
  await nextTick()
  if (visibleMedia.value !== frame) return
  if (frame.kind === 'image') onLoad()
  else status.loading = false
}

function onMovedToFolder(move: LightboxMove) {
  const source = sources.value.find(item => item.data?.id === move.sourceId)
  if (!source) return
  void reloadMovedSource(source, move)
  if (current.value === source) refetchInfo()
}

function sizeVideo(event: Event) {
  const player = event.currentTarget as HTMLVideoElement
  if (player.videoHeight) player.style.setProperty('--ratio', String(player.videoWidth / player.videoHeight))
}

function onBackdropClick() {
  if (props.popup || miniPlayer.value) return
  closeDialog()
}

async function onOpenInWindow() {
  if (props.popup || !__IS_TAURI__ || !current.value || (readOnly.value && !current.value.imageOrigin)) return
  const source = current.value
  const opening = openMediaInWindow(source)
  closeDialog()
  await opening
}

async function onEditImage() {
  if (!current.value) return
  try {
    await openImageEditor(current.value)
  } catch (error) {
    console.warn('Image editor could not be opened', error)
    toast(t('failed_to_load_file'), 'error')
  }
}

const { onMouseDown, onMouseMove, onMouseUp, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel } =
  useLightboxMouseTouch(imgWrapperState, imgState, status, {
    isImage: () => imagePreview.value,
    navigate: dx => dx < 0 ? onNext() : onPrev(),
    details: () => {
      immersive.value = false
      lightboxInfoVisible.value = true
    },
    close: onBackdropClick,
    toggle: () => { immersive.value = !immersive.value },
    fit: resize,
  })

watch(fullPreview, () => { immersive.value = false })
watch([current, fullPreview], onTouchCancel)

const touchHandlers = {
  touchstart(event: TouchEvent) {
    if (!fullPreview.value) return
    if (status.loadError) return onTouchCancel()
    const player = video.value
    if (player && event.target === player) {
      const rect = player.getBoundingClientRect()
      if (event.touches[0].clientY >= rect.bottom - 88 || document.fullscreenElement) return onTouchCancel()
    } else if (event.cancelable) {
      // Suppress the synthetic click on the backdrop or double-click on the image.
      event.preventDefault()
    }
    onTouchStart(event)
  },
  touchmove: onTouchMove,
  touchend: onTouchEnd,
  touchcancel: onTouchCancel,
}
</script>
<style lang="scss" scoped>
.v-on-error {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  pointer-events: none;
}

.loading {
  grid-area: toolbar;
  position: absolute;
  inset: 0 0 auto;
  height: 3px;
  overflow: hidden;
  pointer-events: none;
  z-index: 2;
  opacity: 0;
  animation: showDiv 1ms 300ms forwards;

  &::before {
    content: '';
    display: block;
    width: 32%;
    height: 100%;
    border-radius: 4px;
    background: var(--md-sys-color-primary);
    animation: lightbox-loading 1.55s cubic-bezier(.38, 0, .62, 1) 300ms infinite alternate both;

    @media (prefers-reduced-motion: reduce) {
      margin-inline: auto;
      animation: none;
    }
  }
}

@keyframes lightbox-loading {
  from { transform: translateX(-32%) scaleX(.36); }
  50% { transform: translateX(106.25%); }
  to { transform: translateX(244.5%) scaleX(.36); }
}

.content {
  grid-area: content;
  position: relative;
  overflow: hidden;
  container-type: size;
}

@supports (width: 1cqw) {
  .content {
    --preview-width: 100cqw;
    --preview-height: 100cqh;
  }
}

.lightbox,
.mini-player {
  background: var(--md-sys-color-surface);
  overflow: hidden;
}

.layout {
  position: relative;
  display: grid;
  grid-template-areas:
    'toolbar info'
    'content info'
    'footer info';
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto minmax(0, 1fr) auto;
}

.lightbox .layout {
  height: 100vh;
  height: 100dvh;
  padding-bottom: env(safe-area-inset-bottom);
  box-sizing: border-box;
  .content {
    touch-action: none;
  }
}

.preview-footer {
  grid-area: footer;
  min-width: 0;
  align-self: end;
}

.immersive #lightbox-tools {
  display: none;
}

.mini-player {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 10;
  width: min(360px, calc(100vw - 32px));
  border-radius: 8px;

  .mini-controls {
    grid-area: toolbar;
    text-align: right;
  }

  .content {
    height: auto;
    aspect-ratio: 16 / 9;
    max-height: calc(100dvh - 64px);
  }
}

/* Mobile BottomSheet styles */
.lightbox :deep(.bottom-sheet-content) {
  padding-inline: 24px;
  padding-block: 0;
  max-height: 70vh;
  overflow-y: auto;
}

.sheet-quality {
  display: block;
  margin: 8px 0 16px;
}

.lightbox :deep(.bottom-sheet-footer) {
  padding: 16px 24px 24px;
}

.media-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: var(--md-sys-color-surface);

  &.is-current :is(.v-img-wrapper, video) {
    pointer-events: auto;
  }

  &.is-entering {
    animation: lightbox-media-fade v-bind('fadeDuration + "ms"') ease-out both;

    .v-img-wrapper {
      transition: none;
    }
  }
}

@keyframes lightbox-media-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .media-layer.is-entering { animation-duration: 1ms; }
}

.v-img-wrapper {
  user-select: none;
  position: absolute;
  top: 50%;
  left: 50%;
  transition: transform 180ms, top 180ms, left 180ms;
  width: max-content;

  --fit-width: var(--preview-width, 100vw);
  --fit-height: var(--preview-height, 100vh);

  &.sideways {
    --fit-width: var(--preview-height, 100vh);
    --fit-height: var(--preview-width, 100vw);
  }

  img {
    max-width: calc(var(--fit-width) - 16px);
    max-height: calc(var(--fit-height) - 16px);
    display: block;
  }
}

.v-video-wrapper {
  display: grid;
  place-items: center;
  height: 100%;

  canvas, video {
    width: min(var(--preview-width, 100vw), calc(var(--preview-height, 100vh) * var(--ratio, 1)));
    max-height: var(--preview-height, 100vh);
    object-fit: contain;
  }
}

.btn-prev,
.btn-next {
  border: 0;
  padding: 0;
  user-select: none;
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  cursor: pointer;
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background-color: var(--md-sys-color-surface-container);
  color: var(--md-sys-color-on-surface);
  transition: background-color 150ms, color 150ms;
  z-index: 1;

  svg {
    width: 24px;
    height: 24px;
  }

  &:hover {
    background-color: var(--md-sys-color-primary-container);
    color: var(--md-sys-color-on-primary-container);
  }
}

.btn-next {
  right: 16px;
}

.btn-prev {
  left: 16px;
}
</style>
