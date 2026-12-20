<template>
  <section class="card hardware-sharing-card">
    <header class="card-header">
      <h2 class="card-title">{{ $t('hardware_sharing') }}</h2>
      <VIconButton v-if="inputs && !hasSettings" v-tooltip="$t('hardware_help')" :aria-label="$t('hardware_help')" @click="refreshInputs(); help = true">
        <i-material-symbols:help-outline-rounded aria-hidden="true" />
      </VIconButton>
      <VDropdown v-if="hasSettings" v-model="menu" borderless @update:model-value="open => open && refreshInputs()">
        <template #trigger>
          <VIconButton :aria-label="$t('show_more')"><i-material-symbols:more-horiz /></VIconButton>
        </template>
        <button v-if="hasSettings" class="dropdown-item driver-action" @click="openSettings(speaker)">{{ $t('hardware_open_sound_settings') }}</button>
        <button class="dropdown-item driver-action" @click="menu = false; help = true">{{ $t('hardware_help') }}</button>
        <button v-for="row in hasSettings ? installed : []" :key="row.kind" class="dropdown-item driver-action" :disabled="!canRemove(row)" @click="setup(row, true)">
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
              <VIconButton v-if="((row !== camera && hasSettings) || (inputs?.routing === 'loopback' && (row === speaker || (row === microphone && inputs.usesCable)))) && row.session.status === 'ACTIVE'" v-tooltip="$t('hardware_open_sound_settings')" :aria-label="$t('hardware_open_sound_settings')" :disabled="row.busy" @click="openSettings(row)">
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
            <VFilledButton v-else-if="row === microphone && cableAction" :disabled="installingCable" @click="installCable">
              {{ $t(row.updateAvailable ? 'hardware_update_driver' : 'hardware_install_component') }}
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
        <template v-if="row === microphone && inputs?.routing === 'loopback' && !compact">
          <p v-if="row.session && !row.error" class="help-text">
            {{ $t(inputs.usesCable ? 'hardware_cable_record' : 'hardware_windows_microphone') }}
          </p>
          <p v-if="inputs.cable === 'output' && !row.error" class="help-text">
            {{ $t('hardware_cable_conflict') }}
            <button class="guide-link" @click="openSettings(microphone)">{{ $t('hardware_open_sound_settings') }}</button>
          </p>
        </template>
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
        <p v-if="inputs?.routing === 'sink' && row === speaker && state === 'select-output'" class="help-text">{{ $t('hardware_linux_speaker') }}</p>
      </div>
    </div>
    <p v-if="!loading && !targets.length" class="help-text">{{ $t('hardware_no_devices') }}</p>
    <HardwareGuide
      v-if="help && inputs"
      :routing="inputs.routing"
      :cable="inputs.cable"
      :uses-cable="inputs.usesCable"
      :installing="installingCable"
      :fallback="cableFallback"
      @settings="openSettings(speaker)"
      @install="installCable"
      @close="help = false"
    />
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onActivated, onBeforeUnmount, onDeactivated, onMounted } from 'vue'
import { Translation as I18nT, useI18n } from 'vue-i18n'
import RequestAccessButton from '@/components/RequestAccessButton.vue'
import HardwareGuide from './HardwareGuide.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import DeviceSelect from '@/components/DeviceSelect.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import { openCableSetup } from './hardware-sharing'
import { useHardwareSharing } from './use-hardware-sharing'

const {
  inputs, menu, help, rows, hasSettings, installed, speaker, microphone, camera, compact,
  state, nextFacing, cameraSettingsNeeded, audioFailed, cameraGuide, source, loading, targets,
  refreshInputs, openSettings, canRemove, setup, flipCamera, disconnect, canConnect, connect, activate, leave
} = useHardwareSharing()

const { t } = useI18n()
const installingCable = ref(false)
const cableAction = computed(() => inputs.value?.routing === 'loopback' &&
  (inputs.value.cable === 'missing' || inputs.value.cableVerified === false || microphone.updateAvailable || installingCable.value))
const cableFallback = ref(false)
async function installCable() {
  if (installingCable.value) return
  installingCable.value = true
  cableFallback.value = false
  microphone.error = ''
  try {
    await openCableSetup()
  } catch (error) {
    if (error === 'DRIVER_UNVERIFIED' || microphone.updateAvailable) {
      microphone.error = t('hardware_audio_failed')
    } else {
      cableFallback.value = true
      help.value = true
    }
  } finally {
    await refreshInputs()
    installingCable.value = false
    if (!cableFallback.value && (!inputs.value || cableAction.value)) {
      microphone.error = t('hardware_audio_failed')
    }
  }
}

onMounted(activate)
onActivated(activate)
onDeactivated(leave)
onBeforeUnmount(leave)
</script>

<style scoped>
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
