<template>
  <section ref="camera" class="camera" :class="{ desktop }">
    <Teleport to="#header-start-slot" defer>
      <div class="camera-title">
        <h1>{{ $t('page_title.camera') }}</h1>
        <span v-if="ready && controls">{{ $t(controls.facing === 'FRONT' ? 'camera_front' : 'camera_back') }}</span>
      </div>
    </Teleport>
    <Teleport to="#header-end-slot" defer>
      <v-icon-button
        v-if="controls?.torchAvailable" v-tooltip="lightLabel" :aria-label="lightLabel"
        :variant="controls.torch ? 'filled' : 'standard'" :aria-pressed="controls.torch" :disabled="switching" @click="torch">
        <i-lucide:zap />
      </v-icon-button>
      <FullscreenButton v-if="ready && fullscreenEnabled && !webFullscreen" :is-fullscreen="media.isFullscreen.value" @click="media.toggleFullscreen" />
      <v-icon-button v-tooltip="$t('close')" :aria-label="$t('close')" @click="$router.push('/')">
        <i-material-symbols:close-rounded />
      </v-icon-button>
    </Teleport>

    <div :class="active ? 'studio' : 'empty'">
      <VideoStreamContent
        v-model:canvas="canvas" :active="active" :show-loading="active && !ready"
        :need-https="needHttps" https-message="camera_https" :supported="supported" :prompt="prompt">
        <template #icon><CameraIcon class="badge" /></template>
        <template #actions>
          <RequestAccessButton v-if="supported && !allowed" feature="HARDWARE_CAMERA" filled>{{ $t('hardware_request_access') }}</RequestAccessButton>
          <v-filled-button v-else-if="supported" @click="retry"><i-lucide:rotate-ccw />{{ $t('retry') }}</v-filled-button>
        </template>
      </VideoStreamContent>
      <FullscreenButton v-if="webFullscreen" class="exit-fullscreen" is-fullscreen @click="media.toggleFullscreen" />
      <div v-if="active" class="strip">
        <span v-if="video && (recording || pending)" class="timer">{{ recording ? recordingTime : '00:00' }}</span>
        <v-chip-set v-if="stops.length" class="zoom">
          <v-filter-chip v-for="step in stops" :key="step" :disabled="switching" :selected="step === controls?.zoomPercent" :label="step / 100 + '×'" @click="zoom(step)" />
        </v-chip-set>
      </div>
      <footer v-if="active">
        <v-chip-set class="modes">
          <v-filter-chip :selected="!video" :disabled="busy" :label="$t('camera_photo')" @click="video = false"><CameraIcon /></v-filter-chip>
          <v-filter-chip :selected="video" :disabled="busy || !canRecord" :label="$t('camera_video')" @click="video = true"><i-lucide:video /></v-filter-chip>
        </v-chip-set>
        <div class="capture">
          <v-icon-button v-if="recording" class="snapshot" :disabled="saving || pending || switching" :aria-label="$t('camera_photo')" @click="shoot">
            <CameraIcon />
          </v-icon-button>
          <v-icon-button v-else class="thumb" :disabled="!shot || busy" :aria-label="$t('open')" @click="preview = true">
            <MediaThumbnail v-if="shot" :src="shot.preview" />
            <i-lucide:video v-else-if="video" /><i-lucide:image v-else />
          </v-icon-button>
          <div v-if="recording" class="recording-actions">
            <v-icon-button :aria-label="$t(paused ? 'resume' : 'pause')" @click="togglePause">
              <i-material-symbols:play-arrow-rounded v-if="paused" />
              <i-material-symbols:pause-rounded v-else />
            </v-icon-button>
            <v-icon-button :aria-label="$t('stop_recording')" @click="stopRecording"><i-material-symbols:stop-rounded /></v-icon-button>
          </div>
          <v-icon-button v-else
            class="shutter" :class="{ video, stop: video && pending }" :disabled="!ready || !canCapture || pending || saving || switching"
            :aria-label="$t(video ? 'start_recording' : 'camera_photo')" @click="shoot"></v-icon-button>
          <v-icon-button class="flip" :aria-label="$t('hardware_flip_camera')" :disabled="!nextFacing || switching || busy" @click="flip"><i-lucide:rotate-ccw /></v-icon-button>
        </div>
        <v-text-button v-if="desktop" class="folder" :disabled="!lastPath" :aria-label="$t('show_in_folder')" @click="lastPath && revealInFolder(lastPath)">
          <i-lucide:folder-open /><span>{{ $t('show_in_folder') }}</span>
        </v-text-button>
        <span v-if="!canCapture" class="notice">{{ $t('camera_unsupported') }}</span>
      </footer>
    </div>

    <v-modal v-if="preview && shot" :aria-label="shot.name" :inline="webFullscreen" width="min(80vw, 860px)" @close="preview = false">
      <template #content>
        <video v-if="video" :src="shot.url" controls playsinline class="preview" />
        <img v-else :src="shot.url" class="preview" :alt="shot.name" />
      </template>
      <template #actions>
        <v-text-button @click="preview = false">{{ $t('close') }}</v-text-button>
        <v-filled-button v-if="shot.path" @click="revealInFolder(shot.path)">{{ $t('show_in_folder') }}</v-filled-button>
        <v-filled-button v-else @click="download(shot.url, shot.name)">{{ $t('download') }}</v-filled-button>
      </template>
    </v-modal>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import VideoStreamContent from '@/components/VideoStreamContent.vue'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import { useI18n } from 'vue-i18n'
import { download } from '@/lib/api/file'
import RequestAccessButton from '@/components/RequestAccessButton.vue'
import CameraIcon from '~icons/lucide/camera'
import { useCameraCapture } from './use-camera-capture'
import { zoomStops } from './use-camera'
import { useVideoStreamMedia } from '@/lib/video-stream/media'

const desktop = __IS_TAURI__
const { app } = storeToRefs(useTempStore())
const canvas = ref<HTMLCanvasElement>()
const preview = ref(false)
const { allowed, supported, ready, failure, controls, switching, nextFacing, retry, flip, zoom, torch,
  video, recording, recordingTime, paused, togglePause, stopRecording, pending, saving, recent, canCapture, shoot, lastPath, revealInFolder } = useCameraCapture(canvas)
const stops = computed(() => controls.value ? zoomStops(controls.value) : [])
const busy = computed(() => pending.value || saving.value || recording.value)
const shot = computed(() => video.value ? recent.video : recent.photo)
const canRecord = typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream
const { t } = useI18n()
const active = computed(() => supported.value && allowed.value && !failure.value)
const needHttps = computed(() => !supported.value && !desktop && !window.isSecureContext)
const prompt = computed(() => {
  const device = app.value.deviceName
  if (!supported.value) return { title: t('hardware_unavailable'), hint: t('camera_unsupported') }
  if (!allowed.value) return { title: t('camera_permission'), hint: t('camera_allow', { device }) }
  if (failure.value === 'inUse') return { title: t('camera_in_use'), hint: t('camera_in_use_retry') }
  if (failure.value === 'start') return { title: t('camera_start_unavailable'), hint: t('camera_start_retry') }
  return { title: t('hardware_camera_failed'), hint: t('camera_retry', { device }) }
})
const fullscreenEnabled = desktop || document.fullscreenEnabled
const lightLabel = computed(() => t(controls.value?.torch ? 'camera_light_on' : 'camera_light_off'))
const camera = ref<HTMLElement>()
const media = useVideoStreamMedia(canvas, ref(), camera)
const webFullscreen = computed(() => !desktop && media.isFullscreen.value)
onMounted(media.attachFullscreenListener)
onUnmounted(media.detachFullscreenListener)
</script>

<style scoped lang="scss" src="./camera.scss"></style>
