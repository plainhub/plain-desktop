<template>
  <Teleport to="body">
    <div v-if="tempStore.lightbox.visible || videoLoad" v-show="tempStore.lightbox.visible" :class="{ lightbox: fullPreview, 'lightbox--phone-image': compactImage, 'mini-player': miniPlayer }" @touchmove="fullPreview && preventDefault($event)" @wheel="fullPreview && onWheel($event)">
      <div class="layout">
        <div v-if="miniPlayer" class="mini-controls">
          <v-icon-button v-tooltip="$t('return_to_preview')" :aria-label="$t('return_to_preview')" @click="miniPlayer = false">
            <i-lucide-maximize />
          </v-icon-button>
          <v-icon-button v-tooltip="$t('close')" :aria-label="$t('close')" @click="onCloseDialog">
            <i-material-symbols:close-rounded />
          </v-icon-button>
        </div>
        <LightboxHeader
          v-else
          :current="current"
          :popup="popup"
          :compact="compactImage"
          :read-only="readOnly"
          :transcoded="current?.transcoded"
          :organize-count="organizeCount"
          :info-visible="lightboxInfoVisible"
          @close="onCloseDialog"
          @download="downloadFile"
          @minimize="miniPlayer = true"
          @zoom-in="zoomIn"
          @zoom-out="zoomOut"
          @resize="resize"
          @rotate-left="rotateLeft"
          @rotate-right="rotateRight"
          @toggle-info="lightboxInfoVisible = !lightboxInfoVisible"
          @open-in-window="onOpenInWindow"
          @edit-image="onEditImage"
          @undo-last="onUndoLast"
        />
        <section class="content" v-on="touchHandlers" @click.self="onBackdropClick">
          <div v-if="!compactImage && !miniPlayer && tempStore.lightbox.sources.length > 1 && (loop || imgIndex > 0)" class="btn-prev" @click="onPrev">
            <i-material-symbols:chevron-left-rounded />
          </div>
          <div v-if="!compactImage && !miniPlayer && tempStore.lightbox.sources.length > 1 && (loop || imgIndex < tempStore.lightbox.sources.length - 1)" class="btn-next" @click="onNext">
            <i-material-symbols:chevron-right-rounded />
          </div>
          <div v-if="status.loading" class="loading">
            <v-circular-progress indeterminate />
          </div>
          <div v-else-if="status.loadError" class="v-on-error">
            {{ $t('load_failed', { name: current?.name }) }}
          </div>
          <div v-if="current && isVideo(current.name)" v-show="!status.loading && !status.loadError" class="v-video-wrapper" @click.self="onBackdropClick">
            <video v-if="videoLoad" v-bind="videoLoad" ref="video" controls :src="current.playbackUrl || current.src"
              @error="videoLoad && $event.currentTarget === video && onError($event)"
              @playing="videoLoad && $event.currentTarget === video && onPlaying()" @pause="videoLoad && $event.currentTarget === video && onPause()"
              @volumechange="onVolumeChange" />
          </div>
          <div v-else-if="current && isImage(current.name)" v-show="!status.loading && !status.loadError" class="v-img-wrapper" :style="imgWrapperStyle">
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
import { computed, inject, ref, watch, toRef, onMounted, onUnmounted, unref } from 'vue'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import { preventDefault } from './utils/index'
import { isVideo, isImage, isSvg } from '@/lib/file'
import { getFileName } from '@/lib/file-path'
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
import { useOrganizeUndo } from '@/hooks/organize-undo'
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
} = useLightboxState(isPhone)

const { zoomIn, zoomOut, rotateLeft, rotateRight, resize, onDblclick, onWheel } =
  useLightboxTransform(imgWrapperState, imgState, status)

const { imgSrc, videoLoad, closeDialog, changeIndex, onNext, onPrev } =
  useLightboxNavigation(tempStore, imgIndex, current, imgWrapperState, status, toRef(props, 'loop'), emit as (event: string, ...args: any[]) => void, imageViewQuality)

const miniPlayer = ref(false)
const fullPreview = computed(() => tempStore.lightbox.visible && !miniPlayer.value)
watch(videoLoad, () => { miniPlayer.value = false })

const compactImage = computed(() => !__IS_TAURI__ && !props.popup && unref(isPhone) && fullPreview.value && isImage(current.value?.name || ''))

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

const { count: organizeCount, undoLast, clear: clearOrganizeUndo } = useOrganizeUndo()

function onUndoLast() {
  undoLast()
}

function onUndoKeydown(event: KeyboardEvent) {
  if (!fullPreview.value) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    onUndoLast()
  }
}
onMounted(() => window.addEventListener('keydown', onUndoKeydown))
onUnmounted(() => window.removeEventListener('keydown', onUndoKeydown))

function onCloseDialog() {
  clearOrganizeUndo()
  closeDialog()
}

const { downloadFile, deleteFile, renameFile, handleActionSuccess } =
  useLightboxFileActions(current, refetchInfo, isPhone, lightboxInfoVisible)

const { onLoad, onError, onPlaying, onPause, onVolumeChange } =
  useLightboxEvents(tempStore, current, video, status, imgState, setImgSize, refetchInfo, onCloseDialog, onNext, onPrev, changeIndex, emit as (event: string, ...args: any[]) => void, toRef(props, 'popup'), fullPreview)

interface LightboxMovedEvent {
  id?: string
  path?: string
  newPath?: string
  bucketId?: string
  undo?: boolean
  query?: string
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

/**
 * After a successful lightbox "move to folder", store the moved image's new path and bucket so its
 * displayed path, info query and selected folder are correct. The lightbox stays on the moved image.
 */
async function onMovedToFolder(moved?: LightboxMovedEvent) {
  if (moved?.undo) {
    const id = moved.query?.startsWith('ids:') ? moved.query.slice(4) : ''
    const location = id && !id.includes(',') ? await storedImageLocation(id) : undefined
    if (location) applyMovedLocation(id, location.path, location.bucketId)
    refetchInfo()
    return
  }
  if (moved?.id && moved.newPath) applyMovedLocation(moved.id, moved.newPath, moved.bucketId)
  // Moving to a folder does not advance: the user stays on the moved image and sees its new path
  // and the destination folder selected.
  refetchInfo()
}

function onBackdropClick() {
  if (props.popup || miniPlayer.value) return
  onCloseDialog()
}

async function onOpenInWindow() {
  if (props.popup || !__IS_TAURI__ || readOnly.value || !current.value) return
  const source = current.value
  const opening = openMediaInWindow(source)
  onCloseDialog()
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
  useLightboxMouseTouch(imgWrapperState, imgState, status, compactImage, dx => dx < 0 ? onNext() : onPrev())
const touchHandlers = {
  touchstart(event: TouchEvent) {
    if (compactImage.value || event.target === imgRef.value) onTouchStart(event)
  },
  touchmove: onTouchMove,
  touchend: onTouchEnd,
  touchcancel: onTouchCancel,
}
</script>
<style lang="scss" scoped>
.v-on-error {
  position: absolute;
  top: 50%;
  left: 50%;
}

.loading {
  position: absolute;
  top: 50%;
  left: 50%;
  opacity: 0;
  animation: showDiv 0.5s ease-in-out 0.5s forwards;
}

.content {
  grid-area: content;
  position: relative;
  height: calc(100vh - 56px);

  /* Two-row headers on other narrow previews */
  @media (max-width: 480px) {
    height: calc(100vh - 112px); /* Account for two-row header on mobile */
  }
}

.lightbox,
.mini-player {
  background: var(--md-sys-color-surface);
  overflow: hidden;
}

.lightbox--phone-image {
  --lightbox-image-offset: 0px;

  .layout {
    height: 100vh;
    height: 100dvh;
    grid-template-rows: auto minmax(0, 1fr);
  }

  .content {
    height: auto;
    container-type: size;
    touch-action: none;
  }

  .v-img {
    max-width: calc(100cqw - 16px);
    max-height: calc(100cqh - 16px);
  }
}

.layout {
  display: grid;
  grid-template-areas:
    'toolbar info'
    'content info';
  grid-template-columns: 1fr auto;
  grid-template-rows: auto 1fr;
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

  .v-video-wrapper video {
    width: 100%;
    height: 100%;
    max-width: 100%;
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
  padding: 16px 24px 24px 24px;
  border-top: 1px solid var(--md-sys-color-outline-variant);
}

.v-img-wrapper {
  user-select: none;
  margin: 0;
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50% -50%);
  transition: 0.3s linear;
  will-change: transform opacity;

  img {
    user-select: none;
    user-select: none;
    max-width: 90vw;
    max-height: 90vh;
    display: block;
    position: relative;

    @media (max-width: 750px) {
      max-width: 95vw;
      max-height: 95vh;
    }
  }
}

.v-video-wrapper {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-direction: column;
  height: 100%;


  video {
    height: 95%;
    max-width: 88%;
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
  background-color: rgb(48 48 48 / 35%);
  color: rgb(255 255 255 / 90%);
  transition: background-color 150ms, color 150ms;
  z-index: 1;

  svg {
    width: 24px;
    height: 24px;
  }

  &:hover {
    background-color: rgb(48 48 48 / 60%);
    color: white;
  }
}

.btn-next {
  right: 16px;
}

.btn-prev {
  left: 16px;
}
</style>
