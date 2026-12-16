<template>
  <section class="card hardware-sharing-card">
    <header class="card-header">
      <h2 class="card-title">{{ $t('hardware_sharing') }}</h2>
      <VDropdown v-if="inputs && inputs.routing !== 'loopback' && rows.some(row => row.local !== 'unavailable')" v-model="menu" borderless @update:model-value="open => open && refreshInputs()">
        <template #trigger>
          <VIconButton :aria-label="$t('show_more')"><i-material-symbols:more-horiz /></VIconButton>
        </template>
        <button v-if="hasSettings" class="dropdown-item driver-action" @click="openSettings(speaker)">{{ $t('hardware_open_sound_settings') }}</button>
        <button class="dropdown-item driver-action" @click="menu = false; help = true">{{ $t('hardware_help') }}</button>
        <button v-for="row in installed" :key="row.kind" class="dropdown-item driver-action" :disabled="!canRemove(row)" @click="setup(row, true)">
          {{ $t(row.kind === 'SPEAKER' ? 'hardware_uninstall_speaker' : 'hardware_uninstall_microphone') }}
        </button>
      </VDropdown>
    </header>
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
            <div v-if="row.session && row.target" class="session" :class="{ pending: row === speaker && state === 'select-output', active: !row.target.offline && (row === speaker ? state === 'playing' : row.session.status === 'ACTIVE') }">
              <span>{{ row.target.name }}</span>
              <VIconButton v-if="((row !== camera && hasSettings) || (row === speaker && inputs?.routing === 'loopback')) && row.session.status === 'ACTIVE'" v-tooltip="$t('hardware_open_sound_settings')" :aria-label="$t('hardware_open_sound_settings')" :disabled="row.busy" @click="openSettings(row)">
                <i-material-symbols:settings-outline-rounded />
              </VIconButton>
              <VIconButton v-else-if="row === camera && nextFacing" v-tooltip="$t('hardware_flip_camera')" :aria-label="$t('hardware_flip_camera')" :disabled="row.busy" @click="flipCamera">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 11V8a2 2 0 0 1 2-2h2l2-3h6l2 3h2a2 2 0 0 1 2 2v3m0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3" />
                  <path d="M8 12a4 4 0 0 1 7-2l1 2m0-3v3h-3m3 2a4 4 0 0 1-7 2l-1-2m0 3v-3h3" />
                </svg>
              </VIconButton>
            </div>
            <DeviceSelect v-else v-model="row.id" class="device" size="sm" :aria-label="$t(row.label)" :disabled="row.busy || !!row.session" :devices="row.devices" :placeholder="$t('hardware_choose_device')" />
            <VOutlinedButton v-if="row.session" :disabled="row.busy" @click="disconnect(row)">{{ $t('hardware_disconnect') }}</VOutlinedButton>
            <VFilledButton v-else-if="row === camera && cameraSettingsNeeded" @click="openSettings(row)">
              {{ $t('device_discovery.open_system_settings') }}
              <i-material-symbols:open-in-new-rounded />
            </VFilledButton>
            <VFilledButton v-else-if="row.updateAvailable" :disabled="row.busy" @click="setup(row, false)">
              {{ $t('hardware_update_driver') }}
            </VFilledButton>
            <VFilledButton v-else-if="row.setup" :title="row.kind === 'CAMERA' ? undefined : $t(row === speaker ? 'hardware_install_component_help' : 'hardware_microphone_help')" :disabled="row.busy" @click="setup(row, false)">
              {{ $t(row.kind === 'CAMERA' ? 'hardware_enable_camera' : 'hardware_install_component') }}
            </VFilledButton>
            <VFilledButton v-else-if="row.local === 'unavailable'" disabled :title="!hasSettings ? undefined : $t(row.kind === 'CAMERA' ? 'hardware_camera_unavailable' : 'hardware_installer_unavailable')">
              {{ $t('hardware_unavailable') }}
            </VFilledButton>
            <VFilledButton v-else :title="row === camera && row.target ? $t('hardware_camera_connect', { device: row.target.name }) : undefined" :loading="row.busy" :disabled="!canConnect(row)" @click="connect(row)">
              {{ $t(row.kind === 'SPEAKER' && state === 'restore-output' ? 'hardware_reconnect' : 'connect') }}
            </VFilledButton>
          </template>
        </div>
        <p v-if="row.error" class="help-text" role="alert">{{ row.error }}</p>
        <p v-else-if="row.local === 'updating'" class="help-text" role="status">{{ $t(audioFailed ? 'hardware_audio_failed' : 'hardware_audio_updating') }}</p>
        <p v-else-if="row === camera && cameraGuide" class="help-text" role="status">{{ cameraGuide }}</p>
        <p v-else-if="row.target?.offline" class="help-text">{{ $t('offline') }}</p>
        <I18nT v-else-if="row.target && !row.allowed" keypath="hardware_enable" scope="global" tag="p" class="help-text">
          <template #name>{{ $t(row.label) }}</template>
          <template #link>
            <RequestAccessButton class="request-access" :feature="row.feature" :peer-id="row.target.id">{{ $t('hardware_request_access') }}</RequestAccessButton>
          </template>
        </I18nT>
        <p v-else-if="row === speaker && state === 'unsupported'" class="help-text" role="status">{{ $t('hardware_system_version') }}</p>
        <p v-if="row === speaker && inputs?.routing === 'loopback' && row.session?.status === 'ACTIVE' && source" class="help-text">{{ $t('hardware_audio_source') }} · {{ source }}</p>
        <p v-if="inputs?.routing === 'sink' && row === speaker && state === 'select-output'" class="help-text">{{ $t('hardware_select_system_output', { settings: $t('hardware_sound_settings') }) }}</p>
      </div>
    </div>
    <p v-if="!loading && !targets.length" class="help-text">{{ $t('hardware_no_devices') }}</p>
    <VModal v-if="help" @close="help = false">
      <template #headline>{{ $t('hardware_sharing') }}</template>
      <template #content>
        <I18nT v-for="row in [speaker, microphone]" :key="row.kind" :keypath="row === speaker ? 'hardware_select_system_output' : 'hardware_select_system_input'" tag="p">
          <template #settings>
            <a v-if="hasSettings" class="sound-settings" :href="soundSettingsUrl" @click.prevent="openSettings(row)">{{ $t('hardware_sound_settings') }}</a>
            <span v-else>{{ $t('hardware_sound_settings') }}</span>
          </template>
        </I18nT>
        <p>{{ $t('hardware_select_camera') }}</p>
        <p v-if="hasSettings">{{ $t('hardware_uninstall_help') }}</p>
      </template>
      <template #actions><VTextButton @click="help = false">{{ $t('close') }}</VTextButton></template>
    </VModal>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch } from 'vue'
import { Translation as I18nT, useI18n } from 'vue-i18n'
import RequestAccessButton from '@/components/RequestAccessButton.vue'
import { showActionError } from '@/hooks/show-action-error'
import tapPhone from '@/plugins/tapphone'
import VModal from '@/components/base/VModal.vue'
import VTextButton from '@/components/base/VTextButton.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import DeviceSelect from '@/components/DeviceSelect.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import * as prefs from '@/lib/prefs/core'
import { openNative } from '@/lib/api/subscription-connection'
import { SubscriptionClient } from '@/lib/api/subscription-client'
import { accessUpdated, hardwareSessionChanged } from '@/lib/api/subscription-operations'
import { speakerCardState, type SpeakerOutput } from './speaker-state'
import { soundSettingsUrl, openSoundSettings, openCameraSettings, activateCamera, openDriverPackage, readInputStatus, type InputStatus, readSpeakerOutput, retainOfflineTargets, hardwareCandidates, loadHardwareTarget, readHardwareAccess, readHardwareSessions, setCameraFacing, startHardware, startStream, stopHardware, stopStream, type HardwareSession, type HardwareTarget, type HardwareType } from './hardware-sharing'

const { t } = useI18n()
const live = ref(false)
const loading = ref(false)
const targets = ref<HardwareTarget[]>([])
const output = ref<SpeakerOutput>()
const source = ref<string>()
const inputs = ref<InputStatus>()
const hasSettings = computed(() => inputs.value?.routing === 'settings')
const menu = ref(false)
const help = ref(false)
const candidates = computed(hardwareCandidates)
const ready = reactive(new Set<string>())
const subscriptions = new Map<string, ReturnType<typeof subscribe>>()
const selectedDevices = ref(prefs.get<Partial<Record<Lowercase<HardwareType>, string>>>(prefs.hardwareDevicesKey, {}))
const speaker = makeRow('SPEAKER')
const microphone = makeRow('MICROPHONE')
const camera = makeRow('CAMERA')
const rows = [speaker, microphone, camera]
const installed = computed(() => rows.filter(row => row.kind !== 'CAMERA' && (row.local === 'ready' || row.local === 'inUse')))
const cameraSettingsNeeded = computed(() => camera.local === 'approval' || camera.local === 'notDetected')
const compact = computed(() => !targets.value.length && !camera.setup && !cameraSettingsNeeded.value && !speaker.setup && !rows.some(row => row.updateAvailable || row.local === 'updating' || row.session || row.busy || row.error) && state.value !== 'unsupported' && state.value !== 'restore-output')
type Row = ReturnType<typeof makeRow>

function makeRow(kind: HardwareType) {
  const feature = `HARDWARE_${kind}` as const
  const key = kind.toLowerCase() as Lowercase<HardwareType>
  const devices = computed(() => targets.value.filter(peer => peer.app.capabilities.includes(feature)))
  const local = computed(() => {
    if (kind === 'CAMERA') return inputs.value?.camera
    if (kind === 'MICROPHONE') return inputs.value?.microphone
    return inputs.value?.speaker
  })
  const target = computed(() => devices.value.find(peer => peer.id === selectedDevices.value[key]))
  const id = computed({
    get: () => target.value?.id,
    set(value: string | undefined) {
      if (!value || value === selectedDevices.value[key]) return
      selectedDevices.value = { ...selectedDevices.value, [key]: value }
      void prefs.set(prefs.hardwareDevicesKey, selectedDevices.value)
    },
  })
  return reactive({
    kind, feature, label: `hardware_${key}`, id, target,
    allowed: computed(() => target.value?.app.access.includes(feature)),
    devices, local,
    updateAvailable: computed(() => kind === 'SPEAKER'
      ? inputs.value?.speakerUpdateAvailable
      : kind === 'MICROPHONE' && inputs.value?.microphoneUpdateAvailable),
    setup: computed(() => kind === 'CAMERA'
      ? !!local.value && ['enable', 'location', 'signature', 'failed'].includes(local.value)
      : local.value === 'missing' && (kind !== 'SPEAKER' || output.value === 'missing')),
    session: ref<HardwareSession>(), busy: false, error: '',
  })
}

const nextFacing = computed(() => {
  const session = camera.session
  if (session?.status !== 'ACTIVE' || !session.cameraFacing || camera.target?.offline) return
  const next = session.cameraFacing === 'BACK' ? 'FRONT' : 'BACK'
  return session.availableCameraFacings.includes(next) ? next : undefined
})

async function flipCamera() {
  const session = camera.session
  const facing = nextFacing.value
  if (!camera.id || !session || !facing || camera.busy) return
  camera.busy = true
  camera.error = ''
  try {
    await setCameraFacing(camera.id, session.id, facing)
  } catch (error) {
    if (live.value && camera.session?.id === session.id) camera.error = error instanceof Error ? error.message : t('hardware_camera_failed')
  } finally {
    camera.busy = false
  }
}

const cameraGuide = computed(() => {
  if (camera.session) return ''
  switch (inputs.value?.camera) {
    case 'enable': return t('hardware_camera_setup')
    case 'notDetected': return t('hardware_camera_not_detected')
    case 'approval': return t('hardware_camera_approval')
    case 'location': return t('hardware_camera_location')
    case 'signature': return t('hardware_camera_signature')
    case 'failed': return t('hardware_camera_failed')
    case 'unavailable': return hasSettings.value ? t('hardware_camera_unavailable') : ''
    default: return ''
  }
})

const state = computed(() => {
  if (inputs.value?.routing === 'loopback' && speaker.session?.status === 'ACTIVE') return 'playing'
  return output.value && speakerCardState(output.value, speaker.session?.status)
})
function canConnect(row: Row) {
  return (row.local === 'ready' || row.local === 'installed' || row.local === 'inUse') && !row.busy && !!row.id && ready.has(row.id) && !row.session && !row.target?.offline && !!row.allowed &&
    (row.kind !== 'SPEAKER' || state.value === 'ready' || state.value === 'restore-output')
}

async function refreshOutput() {
  try {
    const result = await readSpeakerOutput()
    if (!live.value) return
    output.value = result.output
    source.value = result.source
  } catch {
    if (live.value && !output.value) speaker.error = t('hardware_output_check_failed')
  }
}
function canRemove(row: Row) {
  return !row.busy && !row.session && row.local === 'ready' && (row !== speaker || output.value !== 'selected')
}

const audioFailed = ref(false)
watch(() => live.value && rows.some(row => row.local === 'updating'), (pending, _, cleanup) => {
  audioFailed.value = false
  if (!pending) return
  const timer = setTimeout(async () => {
    await Promise.all([refreshInputs(), refreshOutput()])
    if (live.value) audioFailed.value = rows.some(row => row.local === 'updating')
  }, 10000)
  cleanup(() => clearTimeout(timer))
})

let check = 0
async function refreshInputs() {
  const current = ++check
  try {
    const result = await readInputStatus()
    if (!live.value || current !== check) return
    inputs.value = result
    if (result.camera === 'ready' && camera.error === t('hardware_camera_approval')) camera.error = ''
  } catch {
    if (live.value && current === check && !cameraSettingsNeeded.value) {
      inputs.value = undefined
      speaker.error = t('hardware_output_check_failed')
    }
  }
}

watch(() => live.value && cameraSettingsNeeded.value, (pending, _, cleanup) => {
  if (!pending) return
  let stopped = false
  let timer = setTimeout(poll, 1000)
  async function poll() {
    await refreshInputs()
    if (!stopped) timer = setTimeout(poll, 1000)
  }
  cleanup(() => {
    stopped = true
    clearTimeout(timer)
  })
})

async function setup(row: Row, uninstall: boolean) {
  menu.value = false
  if (uninstall) {
    await refreshInputs()
    if (!live.value || !canRemove(row)) return
  }
  row.busy = true
  row.error = ''
  try {
    if (row.kind === 'CAMERA') {
      await activateCamera(state => {
        if (!live.value) return
        row.busy = false
        if (!inputs.value) return
        check++
        inputs.value.camera = state
        row.error = ''
      })
      return
    }
    await openDriverPackage(row.kind, uninstall)
  } catch {
    row.error = t(row.kind === 'CAMERA' ? 'hardware_camera_failed' : 'hardware_installer_unavailable')
  }
  row.busy = false
}
async function openSettings(row: Row) {
  menu.value = false
  row.error = ''
  try {
    if (row === camera) await openCameraSettings()
    else await openSoundSettings(inputs.value?.routing)
  } catch {
    row.error = t(row === camera ? 'hardware_camera_approval' : 'hardware_open_sound_failed')
  }
}

watch([() => speaker.session, live], ([current, active], _, cleanup) => {
  if (!active || !current) return
  if (inputs.value?.routing === 'loopback' && current.status === 'ACTIVE') void refreshOutput()
  const timer = setInterval(() => void refreshOutput(), 1500)
  cleanup(() => clearInterval(timer))
})

type TargetCheck = { peer: ReturnType<typeof hardwareCandidates>[number], state: 'queued' | 'loading' | 'done' }
const checks = new Map<string, TargetCheck>()
let running = 0

function updateTargets(id?: string, target?: HardwareTarget) {
  const known = new Map(targets.value.map(item => [item.id, item]))
  if (target) known.set(target.id, target)
  else if (id) {
    const previous = known.get(id)
    if (previous && rows.some(row => row.id === id && row.session)) previous.offline = true
    else known.delete(id)
  }
  const found = candidates.value.flatMap(peer => {
    const item = known.get(peer.id)
    return item ? [{ ...item, name: peer.name, deviceType: peer.deviceType }] : []
  })
  targets.value = retainOfflineTargets(found, targets.value)
}

function refreshTargets(force = true) {
  const online = new Set(candidates.value.map(peer => peer.id))
  for (const id of checks.keys()) if (!online.has(id)) checks.delete(id)
  for (const peer of candidates.value) {
    const check = checks.get(peer.id)
    const previous = check?.peer
    if (previous && (!force || check.state !== 'done') && peer.ip === previous.ip && peer.port === previous.port &&
      peer.token === previous.token && peer.publicKey === previous.publicKey) continue
    checks.set(peer.id, { peer, state: 'queued' })
  }
  updateTargets()
  runChecks()
}

function runChecks() {
  for (const check of checks.values()) {
    if (running >= 4) break
    if (check.state !== 'queued') continue
    check.state = 'loading'
    running++
    void checkTarget(check).finally(() => {
      running--
      if (live.value) runChecks()
    })
  }
  loading.value = Array.from(checks.values()).some(check => check.state !== 'done')
}

async function checkTarget(check: TargetCheck) {
  const { id } = check.peer
  let target: HardwareTarget | undefined
  try {
    target = await loadHardwareTarget(check.peer)
    check.state = 'done'
  } catch (error) {
    if (checks.get(id) === check) console.warn('Could not load hardware target', error)
  }
  if (checks.get(id) !== check) return
  if (check.state !== 'done') checks.delete(id)
  const selected = rows.find(row => row.id === id)?.target
  if (target && selected && !selected.offline) target.app.access = selected.app.access
  updateTargets(id, target)
}

watch(candidates, () => {
  if (live.value) refreshTargets(false)
})

function subscribe(peerId: string) {
  const client = new SubscriptionClient(callbacks => openNative(callbacks, { kind: 'PEER', peerId }), () => live.value)
  client.setOperations([hardwareSessionChanged, accessUpdated])
  let disposed = false
  let sessions = new Map<HardwareType, HardwareSession | undefined>()
  const selected = () => rows.filter(row => row.id === peerId)
  let accessRead = 0
  const offConnection = client.onConnectionChange(connected => {
    if (!connected) {
      ready.delete(peerId)
      sessions = new Map()
      accessRead++
    }
  })
  async function refreshAccess() {
    const current = ++accessRead
    try {
      const access = await readHardwareAccess(peerId)
      if (disposed || current !== accessRead) return
      const target = targets.value.find(peer => peer.id === peerId)
      if (target) target.app.access = access
    } catch (error) {
      if (!disposed && current === accessRead) showActionError(error)
    }
  }
  const offAccess = client.subscribe('accessUpdated', () => {
    tapPhone('')
    return refreshAccess()
  }, undefined, refreshAccess)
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
      if (event.closeReason === 'REVOKED' && row.target) {
        accessRead++
        row.target.app.access = row.target.app.access.filter(feature => feature !== row.feature)
      }
      if (row.kind === 'SPEAKER') void refreshOutput()
    }
  }, () => {
    ready.delete(peerId)
    if (!disposed) for (const row of selected()) row.error = t('hardware_connect_failed')
  }, async () => {
    const current = sessions = new Map<HardwareType, HardwareSession | undefined>()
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
    offAccess()
    off()
    client.stop()
  }
  return { stop, session: (kind: HardwareType) => sessions.get(kind) }
}

watch(() => live.value ? rows.map(row => row.id) : [], (ids, previous) => {
  for (const [index, row] of rows.entries()) {
    if (previous?.[index] !== ids[index]) {
      const id = ids[index]
      row.session = id ? subscriptions.get(id)?.session(row.kind) : undefined
      row.error = ''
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
  row.error = ''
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
      await stopHardware(id, created.id).catch(error => console.warn('Failed to stop hardware session', error))
      if (row.session?.id === created.id) row.session = undefined
    }
    if (!live.value || row.id !== id) return
    const error = cause instanceof Error ? cause.message : cause
    if (error === 'CAMERA_NOT_DETECTED' && inputs.value) {
      check++
      inputs.value.camera = 'notDetected'
    } else if (error === 'CAMERA_START_FAILED') {
      row.error = t('hardware_camera_start_failed')
    } else if (error === 'MICROPHONE_OPEN_FAILED') {
      row.error = t('hardware_microphone_open_failed')
    } else {
      row.error = typeof error === 'string' ? error : t('hardware_connect_failed')
    }
    refreshTargets()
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
    void refreshInputs()
    if (row.kind === 'SPEAKER') await refreshOutput()
  } catch (cause) {
    if (live.value) row.error = cause instanceof Error ? cause.message : t('hardware_connect_failed')
  } finally {
    row.busy = false
  }
}

function focus() {
  void refreshInputs()
  void refreshOutput()
  refreshTargets()
}
function activate() {
  if (live.value) return
  live.value = true
  window.addEventListener('focus', focus)
  void refreshInputs()
  void refreshOutput()
  refreshTargets()
}
function leave() {
  if (!live.value) return
  for (const row of rows) if (row.session?.status === 'READY') void disconnect(row)
  menu.value = false
  help.value = false
  if (camera.setup) camera.busy = false
  live.value = false
  window.removeEventListener('focus', focus)
  checks.clear()
  loading.value = false
}
onMounted(activate)
onActivated(activate)
onDeactivated(leave)
onBeforeUnmount(leave)
</script>

<style scoped>
.sound-settings {
  color: var(--md-sys-color-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.dropdown-item.driver-action {
  width: 100%;
  border: 0;
  font: inherit;
  color: inherit;
  background-color: transparent;
}

.dropdown-item.driver-action:hover:enabled {
  background: var(--md-sys-color-surface-container-highest);
}

.driver-action:disabled {
  opacity: 0.5;
  cursor: default;
}

.hardware-sharing-card {
  container-type: inline-size;
  gap: 16px;
  border-radius: 16px;
}

.controls strong,
.session,
.compact {
  display: flex;
  align-items: center;
  gap: 8px;
}

.compact {
  flex-wrap: wrap;
  gap: 8px 24px;
}

.hardware-row + .hardware-row {
  margin-top: 16px;
}

.compact .hardware-row {
  margin: 0;
}

.controls {
  display: grid;
  grid-template-columns: 128px minmax(0, 1fr) 120px;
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
  width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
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
  padding: 0 8px;
  gap: 8px;
  border-radius: 12px;
  font-size: 0.875rem;
  color: var(--md-sys-color-on-surface);
  background: var(--md-sys-color-surface);
}

.session .btn-icon {
  flex: none;
  margin-inline-start: auto;
  color: var(--md-sys-color-primary);
}

.session span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.session.pending::before,
.session.active::before {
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

.hardware-row .request-access {
  display: inline;
  height: auto;
  padding: 0;
  font: inherit;
  letter-spacing: inherit;
}

.session.pending::before {
  background: #c7810b;
}

@container (width < 384px) {
  .controls {
    grid-template-columns: minmax(0, 1fr) 120px;
  }

  .controls strong {
    grid-column: 1 / -1;
  }
}
</style>
