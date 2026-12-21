<template>
  <h1 class="home-title">
    <span class="device-name">{{ app.deviceName || currentSession?.name || $t('my_phone') }}</span>
    <button
      v-tooltip="$t('edit')"
      class="switch-device-btn"
      :aria-label="$t('edit')"
      @click="editDeviceName"
    >
      <i-lucide:pencil />
    </button>
    <button
      v-tooltip="$t('device_discovery.change_device')"
      class="switch-device-btn"
      :aria-label="$t('device_discovery.change_device')"
      @click="openNearbyDevices"
    >
      <i-lucide:arrow-left-right />
    </button>
  </h1>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { showActionError } from '@/hooks/show-action-error'
import { useI18n } from 'vue-i18n'
import { findLoginPeer } from '@/lib/device/login-peers'
import { getRemoteClientId } from '@/lib/device/client-id'
import { pushModal, openModal } from '@/components/modal'
import NearbyView from '@/views/chat/NearbyView.vue'
import EditValueModal from '@/components/EditValueModal.vue'
import { initMutation, updateDeviceNameGQL } from '@/lib/api/mutation'

const { t } = useI18n()
const { app } = storeToRefs(useTempStore())
const currentSession = computed(() => findLoginPeer(getRemoteClientId()))

function openNearbyDevices() {
  pushModal(NearbyView, { origin: !__IS_TAURI__ })
}

function editDeviceName() {
  openModal(EditValueModal, {
    title: t('device_name'),
    placeholder: t('device_name'),
    value: app.value?.deviceName ?? currentSession.value?.name ?? '',
    mutation: () =>
      initMutation({
        document: updateDeviceNameGQL,
      }, showActionError),
    getVariables: (value: string) => ({ name: value }),
    done: (value: string) => {
      if (app.value) app.value.deviceName = value
    },
  })
}
</script>

<style lang="scss" scoped>
.home-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 0;
  margin-inline: 8px;
  font-size: 1rem;
  white-space: nowrap;
}

.device-name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.switch-device-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  cursor: pointer;

  svg {
    width: 16px;
    height: 16px;
  }

  &:hover {
    background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
    color: var(--md-sys-color-primary);
  }
}
</style>
