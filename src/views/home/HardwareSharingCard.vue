<template>
  <section class="card hardware-sharing-card">
    <h2 class="card-title"><slot name="icon" />{{ $t('hardware_sharing') }}</h2>
    <div :class="{ compact }">
      <div v-for="row in rows" :key="row.kind" class="hardware-row">
        <div class="controls">
          <strong>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path v-if="row.kind === 'SPEAKER'" d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />
              <g v-else-if="row.kind === 'MICROPHONE'">
                <rect x="9" y="2" width="6" height="13" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0m-7 7v4m-3 0h6" />
              </g>
              <g v-else>
                <rect x="2" y="6" width="14" height="12" rx="3" />
                <path d="m16 10 6-3v10l-6-3z" />
              </g>
            </svg>
            {{ $t(row.label) }}
          </strong>
          <template v-if="!compact">
            <div v-if="row.session && row.target" class="session" :class="{ active: row.session.status === 'ACTIVE' && !row.target.offline }">
              <span>{{ row.target.name }}</span>
            </div>
            <DeviceSelect v-else v-model="row.id" class="device" size="sm" :aria-label="$t(row.label)" :disabled="row.busy || !!row.session" :devices="row.devices" :placeholder="$t('hardware_choose_device')" />
            <VOutlinedButton v-if="row.session" :disabled="row.busy" @click="disconnect(row)">{{ $t('hardware_disconnect') }}</VOutlinedButton>
            <VFilledButton v-else-if="row.kind === 'SPEAKER' && state === 'setup'" @click="install">{{ $t('hardware_install_component') }}</VFilledButton>
            <VFilledButton v-else :loading="row.busy" :disabled="!canConnect(row)" @click="connect(row)">
              {{ $t(row.kind === 'SPEAKER' && state === 'restore-output' ? 'hardware_reconnect' : 'connect') }}
            </VFilledButton>
          </template>
        </div>
        <p v-if="row.error" class="help-text" role="alert">{{ row.error }}</p>
        <p v-else-if="row.target?.offline" class="help-text">{{ $t('offline') }}</p>
        <p v-else-if="row.target && !row.allowed" class="help-text">{{ $t('hardware_enable', { name: $t(row.label) }) }}</p>
        <p v-else-if="row.message" class="help-text" role="status">{{ row.message }}</p>
        <template v-if="row.kind === 'SPEAKER'">
          <p v-if="speakerMessage" class="help-text" role="status">{{ speakerMessage }}</p>
          <VOutlinedButton v-if="state === 'select-output' || state === 'restore-output'" @click="openSettings">{{ $t('hardware_open_sound_settings') }}</VOutlinedButton>
        </template>
      </div>
    </div>
    <p v-if="!loading && !targets.length" class="help-text">{{ $t('hardware_no_devices') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DeviceSelect from '@/components/DeviceSelect.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import { preloadLoginPeers } from '@/lib/device/login-peers'
import { openNative } from '@/lib/api/subscription-connection'
import { SubscriptionClient } from '@/lib/api/subscription-client'
import { hardwareSessionChanged } from '@/lib/api/subscription-operations'
import { speakerCardState, type SpeakerOutput } from './speaker-state'
import { openSoundSettings, openSpeakerInstaller, readSpeakerOutput, retainOfflineTargets, hardwareCandidates, loadHardwareTargets, readHardwareSessions, startHardware, startStream, stopHardware, stopStream, type HardwareSession, type HardwareTarget, type HardwareKind } from './hardware-sharing'

const { t } = useI18n()
const live = ref(false)
const loading = ref(false)
const targets = ref<HardwareTarget[]>([])
const output = ref<SpeakerOutput>()
const candidates = computed(hardwareCandidates)
const ready = reactive(new Set<string>())
const subscriptions = new Map<string, ReturnType<typeof subscribe>>()
const rows = [makeRow('SPEAKER'), makeRow('MICROPHONE'), makeRow('CAMERA')]
const compact = computed(() => !targets.value.length && !rows.some(row => row.session || row.busy || row.error || row.message) && !speakerMessage.value)
const speaker = rows[0]
type Row = ReturnType<typeof makeRow>

function makeRow(kind: HardwareKind) {
  const feature = `HARDWARE_${kind}` as const
  const id = ref<string>()
  const devices = computed(() => targets.value.filter(peer => peer.app.capabilities.includes(feature)))
  const target = computed(() => devices.value.find(peer => peer.id === id.value))
  return reactive({
    kind, label: `hardware_${kind.toLowerCase()}`, id, target,
    allowed: computed(() => target.value?.app.access.includes(feature)),
    devices,
    session: ref<HardwareSession>(), busy: false, error: '', message: '',
  })
}

const state = computed(() => output.value && speakerCardState(output.value, speaker.session?.status))
const speakerMessage = computed(() => {
  if (state.value === 'unsupported') return t('hardware_system_version')
  if (state.value === 'setup') return t('hardware_install_component_help')
  if (state.value === 'connecting') return t('hardware_speaker_waiting_audio')
  if (state.value === 'select-output') return t('hardware_select_system_output')
  if (state.value === 'restore-output') return t('hardware_restore_system_output')
  if (state.value === 'playing') return t('hardware_system_playing', { device: speaker.target?.name ?? '' })
  return ''
})

function canConnect(row: Row) {
  return !row.busy && !!row.id && ready.has(row.id) && !row.session && !row.target?.offline && !!row.allowed &&
    (row.kind !== 'SPEAKER' || state.value === 'ready' || state.value === 'restore-output')
}

async function refreshOutput() {
  try {
    const result = await readSpeakerOutput()
    if (live.value) output.value = result
  } catch {
    if (live.value && !output.value) speaker.error = t('hardware_output_check_failed')
  }
}
async function install() {
  try { await openSpeakerInstaller() } catch { speaker.error = t('hardware_installer_unavailable') }
}
async function openSettings() {
  try { await openSoundSettings() } catch { speaker.error = t('hardware_open_sound_failed') }
}

watch([() => speaker.session, live], ([current, active], _, cleanup) => {
  if (!active || !current) return
  const timer = setInterval(() => void refreshOutput(), 1500)
  cleanup(() => clearInterval(timer))
})

let scan = 0
async function refreshTargets() {
  const current = ++scan
  loading.value = true
  try {
    const found = await loadHardwareTargets(candidates.value)
    if (live.value && current === scan) targets.value = retainOfflineTargets(found, targets.value)
  } finally {
    if (current === scan) loading.value = false
  }
}

watch(() => candidates.value.map(({ id, name, deviceType }) => [id, name, deviceType]).flat().join('\0'), () => {
  if (live.value) void refreshTargets()
})

function subscribe(peerId: string) {
  const client = new SubscriptionClient(callbacks => openNative(callbacks, { kind: 'PEER', peerId }), () => live.value)
  client.setOperations([hardwareSessionChanged])
  let disposed = false
  let sessions = new Map<HardwareKind, HardwareSession | undefined>()
  const selected = () => rows.filter(row => row.id === peerId)
  const offConnection = client.onConnectionChange(connected => {
    if (!connected) {
      ready.delete(peerId)
      sessions = new Map()
    }
  })
  const off = client.subscribe('hardwareSessionChanged', (event: HardwareSession) => {
    if (disposed) return
    const row = selected().find(item => item.kind === event.type)
    if (event.status !== 'CLOSED') {
      sessions.set(event.type, event)
      if (row) row.session = event
    } else {
      const previous = sessions.get(event.type)
      if (!previous || previous.id === event.id) sessions.set(event.type, undefined)
      if (row?.session?.id !== event.id) return
      row.session = undefined
      void stopStream(row.kind).catch(() => { row.error = t('hardware_connect_failed') })
      row.message = event.closeReason === 'REVOKED' ? t('hardware_enable', { name: t(row.label) })
        : event.closeReason === 'STOPPED' ? '' : t('hardware_device_disconnected')
      if (row.kind === 'SPEAKER') void refreshOutput()
    }
  }, () => {
    ready.delete(peerId)
    if (!disposed) for (const row of selected()) row.error = t('hardware_connect_failed')
  }, async () => {
    const current = sessions = new Map<HardwareKind, HardwareSession | undefined>()
    try {
      const snapshot = await readHardwareSessions(peerId)
      if (disposed || sessions !== current) return
      for (const session of snapshot) if (!sessions.has(session.type)) sessions.set(session.type, session)
      for (const row of selected()) row.session = sessions.get(row.kind)
      ready.add(peerId)
    } catch {
      if (!disposed) for (const row of selected()) row.error = t('hardware_connect_failed')
    }
  })
  client.start()
  function stop() {
    disposed = true
    ready.delete(peerId)
    offConnection()
    off()
    client.stop()
  }
  return { stop, session: (kind: HardwareKind) => sessions.get(kind) }
}

watch(() => live.value ? rows.map(row => row.id) : [], (ids, previous) => {
  for (const [index, row] of rows.entries()) {
    if (previous?.[index] !== ids[index]) {
      const id = ids[index]
      row.session = id ? subscriptions.get(id)?.session(row.kind) : undefined
      row.error = row.message = ''
    }
  }
  for (const [id, subscription] of subscriptions) if (!ids.includes(id)) {
    subscription.stop()
    subscriptions.delete(id)
  }
  for (const id of ids) if (id && !subscriptions.has(id)) subscriptions.set(id, subscribe(id))
}, { flush: 'sync' })

async function connect(row: Row) {
  const id = row.id
  if (!id || !canConnect(row)) return
  row.busy = true
  row.error = row.message = ''
  let created: HardwareSession | undefined
  try {
    created = await startHardware(id, row.kind)
    if (!live.value || row.id !== id) {
      await stopHardware(id, created.id)
      return
    }
    if (row.session?.status !== 'ACTIVE') row.session = created
    await startStream(id, created.id, row.kind)
    if (row.kind === 'SPEAKER') await refreshOutput()
  } catch (cause) {
    if (created) {
      await stopHardware(id, created.id).catch(() => { row.message = t('hardware_device_disconnected') })
      if (row.session?.id === created.id) row.session = undefined
    }
    if (!live.value || row.id !== id) return
    row.error = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : t('hardware_connect_failed')
    void refreshTargets()
  } finally {
    row.busy = false
  }
}

async function disconnect(row: Row) {
  const current = row.session
  if (!row.id || !current) return
  row.busy = true
  row.error = ''
  try {
    await stopStream(row.kind)
    await stopHardware(row.id, current.id)
    if (row.session?.id === current.id) row.session = undefined
    if (row.kind === 'SPEAKER') await refreshOutput()
  } catch (cause) {
    if (live.value) row.error = cause instanceof Error ? cause.message : t('hardware_connect_failed')
  } finally {
    row.busy = false
  }
}

function focus() {
  void refreshOutput()
  void refreshTargets()
}
async function activate() {
  if (live.value) return
  live.value = true
  window.addEventListener('focus', focus)
  void refreshOutput()
  await preloadLoginPeers()
  if (live.value) void refreshTargets()
}
function leave() {
  if (!live.value) return
  for (const row of rows) if (row.session?.status === 'READY') void disconnect(row)
  live.value = false
  window.removeEventListener('focus', focus)
  scan++
  loading.value = false
}
onMounted(activate)
onActivated(activate)
onDeactivated(leave)
onBeforeUnmount(leave)
</script>

<style scoped>
.hardware-sharing-card {
  container-type: inline-size;
  gap: 16px;
  border-radius: 16px;
}

.hardware-sharing-card .card-title,
.controls strong,
.session,
.compact {
  display: flex;
  align-items: center;
  gap: 8px;
}

.hardware-sharing-card .card-title {
  margin: 0;
  min-height: 32px;
  text-transform: none;
  font-size: 1.125rem;
}

.compact {
  flex-wrap: wrap;
  gap: 8px 24px;
}

.hardware-row + .hardware-row {
  margin-top: 24px;
}

.compact .hardware-row {
  margin: 0;
}

.controls {
  display: grid;
  grid-template-columns: 144px minmax(0, 1fr) minmax(104px, max-content);
  align-items: center;
  gap: 8px;
}

.compact .controls {
  display: flex;
}

.controls strong {
  font-weight: 500;
  font-size: 0.9375rem;
}

.controls strong svg {
  width: 20px;
  height: 20px;
  color: var(--md-sys-color-primary);
}

.controls > button {
  min-height: 40px;
  height: auto;
  border-radius: 24px;
  padding: 4px 8px;
}

.controls .v-outlined-button {
  border: 0;
  background: var(--md-sys-color-primary-container);
}

.device,
.session {
  min-width: 0;
}

.device :deep(.v-select-trigger),
.session {
  height: 40px;
  padding: 0 16px;
  gap: 8px;
  border-radius: 12px;
  font-size: 0.875rem;
  color: var(--md-sys-color-on-surface);
  background: var(--md-sys-color-surface);
}

.session span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.active::before {
  content: '';
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #168464;
}

.hardware-sharing-card .help-text {
  margin: 0;
}

.hardware-row .help-text {
  margin-top: 8px;
}

@container (width < 448px) {
  .controls {
    grid-template-columns: minmax(0, 1fr) minmax(104px, max-content);
  }

  .controls strong {
    grid-column: 1 / -1;
  }
}
</style>
