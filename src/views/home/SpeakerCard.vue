<template>
  <section class="card speaker-card">
    <h2 class="card-title"><slot name="icon" />{{ $t('hardware_speaker') }}</h2>
    <p v-if="state === 'unsupported'" class="help-text">{{ $t('hardware_system_version') }}</p>
    <div v-else class="controls">
      <VSelect v-model="targetId" size="sm" :disabled="busy || !!session" :options="options" :placeholder="$t('hardware_choose_device')" />
      <VFilledButton v-if="state === 'setup'" @click="install">{{ $t('hardware_install_component') }}</VFilledButton>
      <VFilledButton v-else-if="!session && output" :loading="busy" :disabled="!canConnect" @click="connect">
        {{ $t(state === 'restore-output' ? 'hardware_reconnect' : 'connect') }}
      </VFilledButton>
      <VOutlinedButton v-else-if="session" @click="disconnect">{{ $t('hardware_disconnect') }}</VOutlinedButton>
    </div>
    <p v-if="state === 'setup'" class="help-text">{{ $t('hardware_install_component_help') }}</p>
    <p v-else-if="target?.offline" class="help-text">{{ $t('offline') }}</p>
    <p v-else-if="target && !target.allowed" class="help-text">{{ $t('hardware_enable_speaker') }}</p>
    <p v-else-if="state !== 'unsupported' && !loading && !options.length" class="help-text">{{ $t('hardware_no_speakers') }}</p>
    <p v-if="message" class="help-text" role="status">{{ message }}</p>
    <VOutlinedButton v-if="state === 'select-output' || state === 'restore-output'" @click="openSettings">{{ $t('hardware_open_sound_settings') }}</VOutlinedButton>
    <p v-if="error" class="help-text" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import VSelect from '@/components/base/VSelect.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import { preloadLoginPeers } from '@/lib/device/login-peers'
import { openNative } from '@/lib/api/subscription-connection'
import { SubscriptionClient } from '@/lib/api/subscription-client'
import { hardwareSessionChanged } from '@/lib/api/subscription-operations'
import { speakerCardState, type SpeakerOutput } from './speaker-state'
import { openSoundSettings, openSpeakerInstaller, readSpeakerOutput, retainOfflineSpeakers, speakerCandidates, loadSpeakerTargets, readSpeakerSessions, startSpeaker, startSpeakerAudio, stopSpeaker, stopSpeakerAudio, type SpeakerSession, type SpeakerTarget } from './speaker'

const { t } = useI18n()
const live = ref(false)
const targetId = ref<string | number>()
const ready = ref(false)
const busy = ref(false)
const loading = ref(false)
const targets = ref<SpeakerTarget[]>([])
const session = ref<SpeakerSession>()
const closeMessage = ref('')
const output = ref<SpeakerOutput>()
const error = ref('')
const target = computed(() => targets.value.find((item) => item.id === targetId.value))
const options = computed(() => targets.value.map((item) => ({ value: item.id, label: item.name, disabled: item.offline, subtitle: item.offline ? t('offline') : undefined })))
const candidates = computed(speakerCandidates)
const state = computed(() => output.value ? speakerCardState(output.value, session.value?.status) : undefined)
const canConnect = computed(() => (state.value === 'ready' || state.value === 'restore-output') &&
  !busy.value && ready.value && !session.value && !target.value?.offline && target.value?.allowed)
const message = computed(() => {
  if (state.value === 'connecting') return t('hardware_speaker_waiting_audio')
  if (state.value === 'select-output') return t('hardware_select_system_output')
  if (state.value === 'restore-output') return [closeMessage.value, t('hardware_restore_system_output')].filter(Boolean).join(' ')
  if (state.value === 'playing') return t('hardware_system_playing', { device: target.value?.name ?? '' })
  return closeMessage.value
})

async function refreshOutput() {
  try {
    const result = await readSpeakerOutput()
    if (live.value) output.value = result
  } catch {
    if (live.value && !output.value) error.value = t('hardware_output_check_failed')
  }
}

async function install() {
  try { await openSpeakerInstaller() } catch { error.value = t('hardware_installer_unavailable') }
}
async function openSettings() {
  try { await openSoundSettings() } catch { error.value = t('hardware_open_sound_failed') }
}

watch([session, live], ([current, active], _, cleanup) => {
  if (!active || !current) return
  const timer = setInterval(() => void refreshOutput(), 1500)
  cleanup(() => clearInterval(timer))
})
let refresh = 0

async function refreshPeers() {
  const current = ++refresh
  loading.value = true
  try {
    await preloadLoginPeers()
    if (!live.value || current !== refresh) return
    await refreshTargets()
  } finally {
    if (current === refresh) loading.value = false
  }
}

let scan = 0
async function refreshTargets() {
  const current = ++scan
  const found = await loadSpeakerTargets(candidates.value)
  if (live.value && current === scan) targets.value = retainOfflineSpeakers(found, targets.value)
}
watch(() => candidates.value.map(({ id, name }) => [id, name]).flat().join('\0'), () => {
  if (live.value) void refreshTargets()
})

watch([targetId, live], ([value, active], _, cleanup) => {
  ready.value = false
  session.value = undefined
  closeMessage.value = ''
  error.value = ''
  if (!active || typeof value !== 'string') return
  const peerId = value
  const client = new SubscriptionClient((callbacks) => openNative(callbacks, { kind: 'PEER', peerId }), () => live.value)
  client.setOperations([hardwareSessionChanged])
  let sequence = 0
  let disposed = false
  const offConnection = client.onConnectionChange((connected) => {
    if (!connected) ready.value = false
  })
  const off = client.subscribe('hardwareSessionChanged', (event) => {
    sequence++
    if (event.status === 'CLOSED') {
      if (session.value?.id === event.id) {
        void stopSpeakerAudio().catch(() => {})
        setSession(undefined, event.closeReason === 'TIMEOUT' ? t('hardware_speaker_timed_out')
          : event.closeReason === 'REVOKED' ? t('hardware_enable_speaker')
            : event.closeReason === 'DISCONNECTED' ? t('hardware_device_disconnected') : '')
        void refreshOutput()
      }
    } else {
      setSession(event)
    }
  }, () => {
    ready.value = false
    if (!disposed) error.value = t('hardware_speaker_connect_failed')
  }, async () => {
    const before = sequence
    try {
      const [snapshot] = await readSpeakerSessions(peerId)
      if (!disposed && before === sequence) setSession(snapshot)
      if (!disposed) ready.value = true
    } catch {
      if (!disposed) error.value = t('hardware_speaker_connect_failed')
    }
  })
  client.start()
  cleanup(() => {
    disposed = true
    offConnection()
    off()
    client.stop()
  })
})

function setSession(value: SpeakerSession | undefined, message = '') {
  session.value = value
  closeMessage.value = message
}

async function connect() {
  const id = target.value?.id
  if (!id || !canConnect.value) return
  busy.value = true
  error.value = ''
  closeMessage.value = ''
  let created: SpeakerSession | undefined
  try {
    created = await startSpeaker(id)
    if (!live.value || targetId.value !== id) {
      await stopSpeaker(id, created.id)
      return
    }
    if (session.value?.status !== 'ACTIVE') setSession(created)
    await startSpeakerAudio(id, created.id)
    await refreshOutput()
  } catch (cause) {
    if (created) {
      await stopSpeaker(id, created.id).catch(() => {})
      if (session.value?.id === created.id) setSession(undefined)
    }
    if (!live.value || targetId.value !== id) return
    error.value = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : t('hardware_speaker_connect_failed')
    void refreshTargets()
  } finally {
    busy.value = false
  }
}

async function disconnect() {
  const id = targetId.value
  const current = session.value
  if (typeof id !== 'string' || !current) return
  busy.value = true
  error.value = ''
  try {
    await stopSpeakerAudio()
    await stopSpeaker(id, current.id)
    if (session.value?.id === current.id) setSession(undefined)
    await refreshOutput()
  } catch (cause) {
    if (live.value) error.value = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : t('hardware_speaker_connect_failed')
  } finally {
    busy.value = false
  }
}

function activate() {
  if (live.value) return
  live.value = true
  window.addEventListener('focus', refreshOutput)
  void refreshOutput()
  void refreshPeers()
}

function leave() {
  if (!live.value) return
  if (session.value?.status === 'READY') void disconnect()
  live.value = false
  window.removeEventListener('focus', refreshOutput)
  refresh++
  loading.value = false
}
onMounted(activate)
onActivated(activate)
onDeactivated(leave)
onBeforeUnmount(leave)
</script>

<style scoped>
.speaker-card { padding: 16px; }
.card-title { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; font-size: 1rem; }
.controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
</style>
