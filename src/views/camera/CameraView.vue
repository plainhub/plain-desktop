<template>
  <section ref="root" class="camera" :class="{ desktop }">
    <Teleport to="#header-start-slot" defer>
      <div class="camera-title">
        <h1>{{ $t('page_title.camera') }}</h1>
        <span v-if="ready && controls">{{ $t(controls.facing === 'FRONT' ? 'camera_front' : 'camera_back') }}</span>
      </div>
    </Teleport>
    <Teleport to="#header-end-slot" defer>
      <div class="camera-actions">
        <button v-if="controls?.torchAvailable" class="light" :aria-pressed="controls.torch" :disabled="switching" @click="torch">
          <i-lucide:zap />{{ $t(controls.torch ? 'camera_light_on' : 'camera_light_off') }}
        </button>
        <v-icon-button v-if="ready && fullscreenEnabled" :aria-label="$t('fullscreen')" @click="fullscreen">
          <i-material-symbols:fullscreen-rounded />
        </v-icon-button>
        <v-icon-button :aria-label="$t('close')" @click="$router.push('/')"><i-lucide:x /></v-icon-button>
      </div>
    </Teleport>

    <div v-if="!supported || !allowed || failed" class="empty">
      <CameraIcon />
      <template v-if="!supported">
        <h2>{{ $t('hardware_unavailable') }}</h2>
        <p>{{ $t(needHttps ? 'camera_https' : 'camera_unsupported') }}</p>
        <v-filled-button v-if="needHttps" @click="https">{{ $t('use_https_link') }}</v-filled-button>
      </template>
      <template v-else-if="!allowed">
        <h2>{{ $t('camera_permission') }}</h2>
        <p>{{ $t('camera_allow', { device: app.deviceName }) }}</p>
        <RequestAccessButton feature="HARDWARE_CAMERA" filled>{{ $t('camera_request') }}</RequestAccessButton>
      </template>
      <template v-else>
        <h2>{{ $t('hardware_camera_failed') }}</h2>
        <p>{{ $t('camera_retry', { device: app.deviceName }) }}</p>
        <v-filled-button @click="retry"><i-lucide:rotate-ccw />{{ $t('retry') }}</v-filled-button>
      </template>
    </div>

    <div v-else class="studio">
      <div class="finder"><canvas ref="canvas" /><v-circular-progress v-if="!ready" indeterminate /></div>
      <div class="strip">
        <span v-if="video && (recording || pending)" class="timer">{{ recording ? recordingTime : '00:00' }}</span>
        <div v-if="stops.length" class="zoom">
          <button v-for="step in stops" :key="step" :disabled="switching" :aria-pressed="step === controls?.zoomPercent" @click="zoom(step)">{{ step / 100 }}×</button>
        </div>
      </div>
      <footer>
        <div class="modes">
          <button :aria-pressed="!video" :disabled="busy" @click="video = false"><CameraIcon />{{ $t('camera_photo') }}</button>
          <button :aria-pressed="video" :disabled="busy || !canRecord" :title="canRecord ? '' : $t('recording_not_supported')" @click="video = true"><i-lucide:video />{{ $t('camera_video') }}</button>
        </div>
        <div class="capture">
          <button class="thumb" :disabled="!shot || busy" :aria-label="$t('open')" @click="preview = true">
            <img v-if="shot" :src="shot.preview" alt="" />
            <i-lucide:video v-else-if="video" /><i-lucide:image v-else />
          </button>
          <button
            class="shutter" :class="{ video, stop: video && (pending || recording) }" :disabled="!ready || !canCapture || pending || saving || (switching && !recording)"
            :aria-label="$t(video ? recording ? 'stop_recording' : 'start_recording' : 'camera_photo')" @click="shoot"></button>
          <button class="flip" :aria-label="$t('hardware_flip_camera')" :disabled="!nextFacing || switching || busy" @click="flip"><i-lucide:rotate-ccw /></button>
        </div>
        <button v-if="desktop" class="folder" :disabled="!lastPath" :aria-label="$t('show_in_folder')" @click="lastPath && revealInFolder(lastPath)">
          <i-lucide:folder-open /><span>{{ $t('show_in_folder') }}</span>
        </button>
        <span v-if="!canCapture" class="notice">{{ $t('camera_unsupported') }}</span>
      </footer>
    </div>

    <v-modal v-if="preview && shot" width="min(80vw, 860px)" @close="preview = false">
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
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { buildUrl } from '@/lib/url'
import { download } from '@/lib/api/file'
import RequestAccessButton from '@/components/RequestAccessButton.vue'
import CameraIcon from '~icons/lucide/camera'
import { useCameraCapture } from './use-camera-capture'
import { zoomStops } from './use-camera'
import { useScreenMirrorMedia } from '../screen-mirror/screen-mirror-media'

const desktop = __IS_TAURI__
const { app } = storeToRefs(useTempStore())
const root = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const preview = ref(false)
const { allowed, supported, ready, failed, controls, switching, nextFacing, retry, flip, zoom, torch,
  video, recording, recordingTime, pending, saving, recent, canCapture, shoot, lastPath, revealInFolder } = useCameraCapture(canvas)
const stops = computed(() => controls.value ? zoomStops(controls.value) : [])
const busy = computed(() => pending.value || saving.value || recording.value)
const shot = computed(() => video.value ? recent.video : recent.photo)
const canRecord = typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream
const needHttps = !desktop && !window.isSecureContext
const https = () => window.open(buildUrl('https', window.location.hostname, app.value.httpsPort), '_blank', 'noopener')
const fullscreenEnabled = desktop || document.fullscreenEnabled
const { toggleFullscreen: fullscreen } = useScreenMirrorMedia(canvas, ref(), () => root.value?.closest('.main-view-root'))
</script>

<style scoped lang="scss" src="./camera.scss"></style>
