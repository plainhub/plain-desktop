<template>
  <v-dropdown v-if="pendingPhones.length || failure" v-model="open" align-left>
    <template #trigger>
      <v-icon-button class="usb-menu-trigger" aria-label="USB" :aria-expanded="open">
        <DeviceTransportIcon aria-hidden="true" />
        <span class="usb-warning" aria-hidden="true">!</span>
      </v-icon-button>
    </template>
    <div class="usb-connection-menu">
      <strong>USB</strong>
      <div v-for="phone in pendingPhones" :key="phone.id" class="usb-phone">
        <span>{{ phone.name }}</span>
        <v-filled-button :loading="connecting?.id === phone.id" :disabled="!!connecting" @click="requestUsb(phone)">
          {{ $t(failure?.id === phone.id ? 'retry' : 'connect') }}
        </v-filled-button>
      </div>
      <p v-if="failure" role="alert">{{ $t(failure.message) }}</p>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useUsbConnection } from '@/hooks/usb-connection'

const open = ref(false)
const { pendingPhones, connecting, failure, requestUsb } = useUsbConnection()

watch(open, value => {
  if (!value) failure.value = undefined
})
watch([pendingPhones, failure], ([phones, error]) => {
  if (!phones.length && !error) open.value = false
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
  background: var(--md-sys-color-error);
  color: var(--md-sys-color-on-error);
  font-size: 10px;
  font-weight: 700;
  line-height: 12px;
  text-align: center;
}
.usb-connection-menu {
  width: min(300px, calc(100vw - 56px));
  padding: 12px;
  display: grid;
  gap: 12px;
  -webkit-app-region: no-drag;
}
.usb-phone {
  display: flex;
  align-items: center;
  gap: 12px;
}
.usb-phone > span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.usb-phone > button {
  flex: none;
}
.usb-connection-menu p {
  margin: 0;
  font-size: .875rem;
  color: var(--md-sys-color-error);
}
</style>
