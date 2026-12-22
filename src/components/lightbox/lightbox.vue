<template>
  <Teleport to="body">
    <div v-if="tempStore.lightbox.visible || videoLoad" v-show="tempStore.lightbox.visible" :class="{ lightbox: fullPreview, 'mini-player': miniPlayer }">
      <div class="layout" :class="{ immersive }">
        <div v-if="!miniPlayer" id="lightbox-tools" />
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
        <section class="content" v-on="touchHandlers" @wheel="imagePreview && onWheel($event)" @click.self="onBackdropClick">
          <div v-if="showArrows && (loop || imgIndex > 0)" class="btn-prev" @touchstart.stop @click="onPrev">
            <i-material-symbols:chevron-left-rounded />
          </div>
          <div v-if="showArrows && (loop || imgIndex < sources.length - 1)" class="btn-next" @touchstart.stop @click="onNext">
            <i-material-symbols:chevron-right-rounded />
          </div>
          <div v-if="status.loading" class="loading">
            <v-circular-progress indeterminate />
          </div>
          <div v-else-if="status.loadError" class="v-on-error">
            {{ $t('load_failed', { name: current?.name }) }}
          </div>
          <div v-if="current && isVideo(current.name)" v-show="!status.loading && !status.loadError" class="v-video-wrapper" @click.self="onBackdropClick">
            <video
              v-if="videoLoad" v-bind="videoLoad" ref="video" controls :src="currentUrl"
              @resize="sizeVideo"
              @error="videoLoad && $event.currentTarget === video && onError($event)"
              @playing="videoLoad && $event.currentTarget === video && onPlaying()" @pause="videoLoad && $event.currentTarget === video && onPause()"
              @volumechange="onVolumeChange" />
          </div>
          <div v-else-if="current && imagePreview" v-show="!status.loading && !status.loadError" class="v-img-wrapper" :class="{ sideways: imgWrapperState.rotateDeg % 180 !== 0 }" :style="imgWrapperStyle">
            <img
              ref="imgRef"
              draggable="false"
              class="v-img"
              :style="isSvg(current.name) ? 'min-width: ' + imgState.width + 'px;' : ''"
              :src="imgSrc"
              @mousedown="onMouseDown"
              @mouseup="onMouseUp"
              @mousemove="onMouseMove"
              @load="onLoad"
              @error="onError"
              @dblclick="onDblclick"
              @dragstart="
                (e) => {
                  e.preventDefault()
                }
              "
            />
          </div>
        </section>
        <LightboxThumbnails
          v-if="fullPreview && multiple"
          v-show="!immersive"
          :sources="sources"
          :index="imgIndex"
          :ready="!!current && !status.loading"
          @select="changeIndex"
        />
        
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
          v-if="isImage(current.name)"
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
          v-if="showMoveToFolders"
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
import { isTrashedMediaPath } from '@/lib/media/trash-path'
import { computed, inject, ref, toRef, unref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import { isVideo, isImage, isSvg } from '@/lib/file'
import { getFileName, joinPath } from '@/lib/file-path'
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
import { gqlFetch } from '@/lib/api/gql-client'
import { imagesGQL } from '@/lib/api/query'
import type { ISource } from './types'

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

const { imgSrc, currentUrl, videoLoad, closeDialog, changeIndex, onNext, onPrev } =
  useLightboxNavigation(tempStore, imgIndex, current, imgWrapperState, status, toRef(props, 'loop'), emit as (event: string, ...args: any[]) => void, imageViewQuality)

const miniPlayer = computed(() => tempStore.lightbox.miniPlayer)
const fullPreview = computed(() => tempStore.lightbox.visible && !miniPlayer.value)

const sources = computed(() => tempStore.lightbox.sources)
const multiple = computed(() => sources.value.length > 1)
const imagePreview = computed(() => isImage(current.value?.name || ''))
const compact = computed(() => !__IS_TAURI__ && !props.popup && unref(isPhone))
const immersive = ref(false)
const showArrows = computed(() => fullPreview.value && multiple.value && !compact.value && !immersive.value)

const readOnly = computed(() => tempStore.lightbox.readOnly)
const detailSource = computed(() => {
  const source = current.value
  if (!source || !tempStore.lightbox.visible) return undefined
  if (isVideo(source.name) && (!lightboxInfoVisible.value || miniPlayer.value)) return undefined
  return source
})
const { refetchInfo, tagsMap, itemTags } = useLightboxQueries(detailSource, fileInfo, readOnly)

const showMoveToFolders = computed(
  () => !readOnly.value && current.value?.type === DataType.IMAGE && !isTrashedMediaPath(current.value?.path),
)

const { downloadFile, deleteFile, renameFile, handleActionSuccess } =
  useLightboxFileActions(current, refetchInfo, isPhone, lightboxInfoVisible)

const { onLoad, onError, onPlaying, onPause, onVolumeChange } =
  useLightboxEvents(tempStore, current, video, status, setImgSize, refetchInfo, closeDialog, onNext, onPrev, changeIndex, emit as (event: string, ...args: any[]) => void, toRef(props, 'popup'), fullPreview)

interface LightboxMovedEvent {
  id: string
  destDir: string
  bucketId: string
}

function applyMovedLocation(id: string, newPath: string, bucketId?: string) {
  const name = getFileName(newPath)
  const update = (source: ISource) => {
    if (source.path === newPath && source.data?.bucketId === bucketId) return
    source.path = newPath
    source.name = name
    // Resolved resource URLs point at the old path; drop them so the image reloads from the new path.
    source.src = ''
    source.playbackUrl = undefined
    if (source.data) {
      source.data.path = newPath
      if ('name' in source.data) source.data.name = name
      if (bucketId) source.data.bucketId = bucketId
    }
  }
  for (const source of tempStore.lightbox.sources) {
    if (source.data?.id === id) update(source)
  }
  if (current.value?.data?.id === id) update(current.value)
}

async function storedImageLocation(id: string): Promise<{ path: string; bucketId: string } | undefined> {
  try {
    const { data, errors } = await gqlFetch<{ images: { id: string; path: string; bucketId: string }[] }>(imagesGQL, {
      query: 'ids:' + JSON.stringify(id),
      offset: 0,
      limit: 1,
      sortBy: 'TAKEN_AT_DESC',
      skipCount: true,
    })
    const row = errors?.length ? undefined : data?.images?.find((item) => item.id === id)
    return row?.path ? { path: row.path, bucketId: row.bucketId } : undefined
  } catch {
    return undefined
  }
}

async function onMovedToFolder(moved: LightboxMovedEvent) {
  const stored = await storedImageLocation(moved.id)
  const movedSource = tempStore.lightbox.sources.find((source) => source.data?.id === moved.id)
  const location = stored ?? (movedSource
    ? { path: joinPath(moved.destDir, getFileName(movedSource.path)), bucketId: moved.bucketId }
    : undefined)
  if (location) applyMovedLocation(moved.id, location.path, location.bucketId || moved.bucketId)
  refetchInfo()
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
  if (props.popup || !__IS_TAURI__ || readOnly.value || !current.value) return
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

watch([current, fullPreview], () => {
  immersive.value = false
  onTouchCancel()
})

const touchHandlers = {
  touchstart(event: TouchEvent) {
    if (!fullPreview.value) return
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
.v-on-error,
.loading {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
}

.loading {
  opacity: 0;
  animation: showDiv 0.5s ease-in-out 0.5s forwards;
}

.content {
  grid-area: content;
  position: relative;
  overflow: hidden;
  container-type: size;
}

.lightbox,
.mini-player {
  background: var(--md-sys-color-surface);
  overflow: hidden;
}

.layout {
  display: grid;
  grid-template-areas:
    'toolbar info'
    'content info'
    'thumbnails info'
    'tools info';
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto minmax(0, 1fr) auto auto;
}

.lightbox .layout {
  height: 100dvh;
  padding-bottom: env(safe-area-inset-bottom);
  box-sizing: border-box;
  .content {
    touch-action: none;
  }
}

#lightbox-tools {
  grid-area: tools;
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

.v-img-wrapper {
  user-select: none;
  position: absolute;
  top: 50%;
  left: 50%;
  transition: transform 180ms, top 180ms, left 180ms;
  width: max-content;

  --fit-width: 100cqw;
  --fit-height: 100cqh;

  &.sideways {
    --fit-width: 100cqh;
    --fit-height: 100cqw;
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

  video {
    width: min(100cqw, calc(100cqh * var(--ratio, 1)));
    max-height: 100cqh;
    object-fit: contain;
  }
}

.btn-prev,
.btn-next {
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
