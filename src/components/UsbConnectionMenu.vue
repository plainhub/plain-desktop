<template>
  <v-dropdown v-if="phones.length || working || failure" v-model="open" align-left>
    <template #trigger>
      <v-icon-button class="usb-menu-trigger" aria-label="USB" :aria-expanded="open">
        <DeviceTransportIcon aria-hidden="true" />
        <span v-if="hasPending || failure" :class="{ failed: failure }" class="usb-warning" aria-hidden="true">!</span>
      </v-icon-button>
    </template>
    <div class="usb-connection-menu">
      <div class="usb-heading">
        <strong>{{ hasPending ? $t('usb_prompt.title') : 'USB' }}</strong>
        <p v-if="hasPending">{{ $t('usb_prompt.description') }}</p>
      </div>
      <div v-for="phone in phones" :key="phone.id" class="usb-phone">
        <i-lucide:smartphone aria-hidden="true" />
        <div class="usb-phone-name">
          {{ phone.name }}
          <small v-if="phone.connected">{{ $t('usb_prompt.connected') }}</small>
        </div>
        <v-text-button v-if="phone.connected" :loading="working?.id === phone.id" :disabled="!!working" @click="requestUsb(phone)">
          {{ $t('usb_prompt.disconnect') }}
        </v-text-button>
        <v-filled-button v-else :loading="working?.id === phone.id" :disabled="!!working" @click="requestUsb(phone)">
          {{ $t(failure?.id === phone.id ? 'retry' : 'connect') }}
        </v-filled-button>
      </div>
      <div v-if="working && !phones.some(phone => phone.id === working?.id)" role="status" class="usb-operation">
        <v-circular-progress indeterminate class="sm" aria-hidden="true" />
        {{ $t(working.connected ? 'usb_prompt.disconnecting' : 'usb_prompt.connecting') }}
      </div>
      <p v-if="failure" role="alert">{{ $t(failure.message) }}</p>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useUsbConnection } from '@/hooks/usb-connection'

const open = ref(false)
const { phones, hasPending, working, failure, requestUsb } = useUsbConnection()

watch(open, value => {
  if (!value) failure.value = undefined
})
watch([phones, working, failure], ([devices, active, error]) => {
  if (!devices.length && !active && !error) open.value = false
})
</script>

<style scoped>
.usb-menu-trigger {
  position: relative;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  -webkit-app-region: no-drag;
}
.usb-warning {
  position: absolute;
  inset-block-start: 1px;
  inset-inline-end: 1px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fbc02d;
  color: #302400;
  font-size: 10px;
  font-weight: 700;
  line-height: 12px;
  text-align: center;
}
.usb-warning.failed {
  background: var(--md-sys-color-error);
  color: var(--md-sys-color-on-error);
}
.usb-connection-menu {
  width: min(320px, calc(100vw - 64px));
  padding: 16px;
  display: grid;
  gap: 12px;
  -webkit-app-region: no-drag;
}
.usb-heading {
  display: grid;
  gap: 6px;
}
.usb-connection-menu p {
  margin: 0;
  font-size: .875rem;
  line-height: 1.5;
  color: var(--md-sys-color-on-surface-variant);
}
.usb-phone {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 10px 10px 12px;
  border-radius: 12px;
  background: var(--md-sys-color-surface-container-low);
}
.usb-phone > svg {
  flex: none;
  width: 18px;
  height: 18px;
  color: var(--md-sys-color-on-surface-variant);
}
.usb-phone-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.usb-phone-name small {
  display: block;
  color: var(--md-sys-color-on-surface-variant);
}
.usb-phone > button {
  flex: none;
}
.usb-operation {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--md-sys-color-on-surface-variant);
  font-size: .875rem;
}
.usb-connection-menu [role="alert"] {
  color: var(--md-sys-color-error);
}
</style>
