<template>
  <div class="about">
    <div class="about-card">
      <div class="logo-wrap">
        <div class="logo-glow" />
        <img class="logo" src="/logo.svg" alt="PlainApp" draggable="false" />
      </div>

      <p class="version">{{ $t('version') }} {{ version }}</p>

      <transition name="fade">
        <div v-if="status" class="status" :class="statusClass()">
          <template v-if="status === 'loading'">
            <span class="spinner" /> {{ $t('checking_update') }}
          </template>
          <template v-else-if="status === 'success' && result?.hasUpdate">
            <span class="ok">🎉</span> {{ $t('update_available', { version: result.latestVersion }) }}
            <button v-if="supportsDirectUpdate" class="link" :disabled="installing" @click="installUpdate">
              {{ $t(installing ? 'installing_update' : updateOnly ? 'update_now' : 'install_update') }}
            </button>
            <button v-else class="link" @click="goToRelease">{{ $t('view_release') }}</button>
          </template>
          <template v-else-if="status === 'success'">
            <span class="ok">✓</span> {{ $t('up_to_date') }}
          </template>
          <template v-else-if="status === 'error'">
            <span class="err">!</span> {{ error }}
          </template>
        </div>
      </transition>
      <div v-if="installing" class="progress-track" role="progressbar" :aria-label="$t('installing_update')" :aria-valuenow="progress ?? undefined">
        <div class="progress-fill" :class="{ indeterminate: progress === null }" :style="progress === null ? undefined : { width: progress + '%' }" />
      </div>
      <p v-if="installError" class="status is-error" role="alert">{{ installError }}</p>
    </div>

    <div v-if="!updateOnly" class="about-debug surface-card">
      <div class="debug-head">
        <span>{{ $t('debug_info') }}</span>
        <v-filled-button :class="{ copied }" @click="copyInfo">
          {{ copied ? $t('debug_copied') : $t('debug_copy') }}
        </v-filled-button>
      </div>
      <pre class="debug-body">{{ debugInfo }}</pre>
    </div>

    <div v-if="!updateOnly" class="community">
      <v-icon-button v-for="link in links" :key="link.name" :aria-label="link.name" @click="openUrl(link.url)">
        <component :is="link.icon" aria-hidden="true" />
      </v-icon-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Discord from '@/assets/discord.svg?component'
import GitHub from '@/assets/github.svg?component'
import X from '@/assets/x.svg?component'
import Reddit from '@/assets/reddit.svg?component'
import YouTube from '@/assets/youtube.svg?component'
import { GqlError } from '@/lib/api/gql-error'

import { ref, onMounted, onUnmounted, watch } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { Capability } from '@/lib/data'
import { hasFeature } from '@/lib/feature'
import { gqlFetchOp } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { appUpdateGQL } from '@/lib/api/query'
import { Channel, invoke } from '@/lib/api/native-invoke'
import { openUrl } from '@/lib/browser'
import { copyTextToClipboard } from '@/lib/clipboard'

type UpdateCheck = Pick<GqlResultType<'appUpdateGQL'>['appUpdate'], 'hasUpdate' | 'latestVersion' | 'url'>

const links = [
  { name: 'Discord', icon: Discord, url: 'https://discord.gg/RQWcS6DEEe' },
  { name: 'GitHub', icon: GitHub, url: 'https://github.com/plainhub/plain-app' },
  { name: 'X', icon: X, url: 'https://x.com/ismartcoding' },
  { name: 'Reddit', icon: Reddit, url: 'https://www.reddit.com/r/plainapp' },
  { name: 'YouTube', icon: YouTube, url: 'https://www.youtube.com/@ismartcoding' },
]

const { app } = storeToRefs(useTempStore())
const version = __APP_VERSION__
const status = ref<'loading' | 'success' | 'error' | ''>('')
const result = ref<UpdateCheck | null>(null)
const error = ref('')
const debugInfo = ref('')
const copied = ref(false)
const installing = ref(false)
const progress = ref<number | null>(null)
const installError = ref('')
const supportsDirectUpdate = (window as Window & { __PLAIN_DESKTOP_UPDATE__?: boolean }).__PLAIN_DESKTOP_UPDATE__ === true


const updateOnly = ref(__IS_TAURI__ && new URLSearchParams(location.search).has('update'))

function buildInfo() {
  debugInfo.value = [
    `App version: ${version}`,
    `Platform: ${navigator.platform}`,
    `Language: ${navigator.language}`,
    `WebView: ${navigator.userAgent}`,
  ].join('\n')
}

async function copyInfo() {
  const ok = await copyTextToClipboard(debugInfo.value)
  copied.value = ok
  setTimeout(() => (copied.value = false), 1500)
}

const statusClass = () => {
  if (status.value === 'success') return result.value?.hasUpdate ? 'is-update' : 'is-ok'
  if (status.value === 'error') return 'is-error'
  return ''
}

async function runCheck() {
  if (status.value === 'loading' || installing.value) return
  installError.value = ''
  status.value = 'loading'
  error.value = ''
  try {
    if (__IS_TAURI__) {
      result.value = await invoke<UpdateCheck>('check_desktop_update', { refresh: !updateOnly.value })
    } else {
      const response = await gqlFetchOp('appUpdateGQL', appUpdateGQL, undefined)
      if (response.errors?.length) throw GqlError.fromGraphql(response.errors[0])
      result.value = response.data.appUpdate
    }
    status.value = 'success'
  } catch (e) {
    status.value = 'error'
    error.value = String(e)
  }
}

async function installUpdate() {
  if (installing.value) return
  installing.value = true
  installError.value = ''
  try {
    const channel = new Channel<number | null>((value) => { progress.value = value })
    await invoke('install_desktop_update', { progress: channel })
  } catch (error) {
    installError.value = String(error)
    installing.value = false
    progress.value = null
  }
}

function goToRelease() {
  if (result.value?.url) openUrl(result.value.url)
}

buildInfo()
if (__IS_TAURI__) {
  const listener = listen<boolean>('about-opened', ({ payload }) => {
    updateOnly.value = payload
    void runCheck()
  })
  onUnmounted(() => { void listener.then(stop => stop()) })
  onMounted(runCheck)
} else {
  watch(() => hasFeature(Capability.APP_UPDATES, app.value?.capabilities), (supported) => {
    if (supported) void runCheck()
  }, { immediate: true })
}
</script>

<style scoped>
.about {
  height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: safe center;
  gap: 16px;
  padding: 24px;
  box-sizing: border-box;
  background: var(--md-sys-color-background);
  color: var(--md-sys-color-on-surface);
  overflow-y: auto;
}

.community {
  display: flex;
  gap: 8px;
}

.community .btn-icon {
  flex-basis: 40px;
  width: 40px;
  height: 40px;
}

.community :deep(svg) {
  width: 24px;
  height: 24px;
}

.progress-track {
  width: 100%;
  margin-top: 8px;
}

.progress-fill.indeterminate {
  width: 25%;
  animation: slide 1.2s ease-in-out infinite alternate;
}

@keyframes slide {
  to {
    transform: translateX(300%);
  }
}

.about-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  width: 100%;
  max-width: 320px;
}

.logo-wrap {
  position: relative;
  width: 120px;
  height: 120px;
  margin-bottom: 16px;
}

.logo-glow {
  position: absolute;
  inset: 0;
  border-radius: 32px;
  background: radial-gradient(
    circle,
    color-mix(in srgb, var(--md-sys-color-primary) 38%, transparent),
    transparent 70%
  );
  filter: blur(14px);
  animation: breathe 3s ease-in-out infinite;
}

@keyframes breathe {
  0%,
  100% {
    opacity: 0.55;
    transform: scale(0.96);
  }
  50% {
    opacity: 1;
    transform: scale(1.04);
  }
}

.logo {
  position: relative;
  width: 120px;
  height: 120px;
  border-radius: 28px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.18);
}

.version {
  margin: 4px 0 16px;
  font-size: 12px;
  color: var(--md-sys-color-on-surface-variant);
}

.status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  padding: 8px 14px;
  border-radius: 12px;
  min-height: 38px;
  box-sizing: border-box;
}

.status.is-ok {
  color: var(--md-sys-color-on-surface);
  background: var(--md-sys-color-surface-container-high);
}

.status.is-update {
  color: var(--md-sys-color-primary);
  background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
}

.status.is-error {
  color: var(--md-sys-color-error);
  background: color-mix(in srgb, var(--md-sys-color-error) 12%, transparent);
}

.ok {
  font-weight: 700;
}

.err {
  font-weight: 700;
}

.link {
  margin-left: 4px;
  padding: 4px 10px;
  border: none;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--md-sys-color-on-primary);
  background: var(--md-sys-color-primary);
  cursor: pointer;
}

.spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid color-mix(in srgb, var(--md-sys-color-on-primary) 55%, transparent);
  border-top-color: var(--md-sys-color-on-primary);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.about-debug {
  width: 100%;
  max-width: 420px;
  box-sizing: border-box;
}

.debug-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--md-sys-color-on-surface-variant);
}

.copied {
  opacity: 0.75;
}

.debug-body {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.5;
  color: var(--md-sys-color-on-surface);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 160px;
  overflow: auto;
}
</style>