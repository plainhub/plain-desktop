<template>
  <span class="peer-icon" aria-hidden="true">
    <DeviceTypeIcon :device-type="deviceType" />
    <span v-if="fullControl" v-tooltip="$t('login_device_hint')" class="login-badge"><i-material-symbols:key-rounded /></span>
    <span v-else-if="usb" class="usb-badge"><DeviceTransportIcon /></span>
    <span v-if="online" class="online-dot" />
  </span>
</template>

<script setup lang="ts">
import type { DeviceType } from '@/lib/status'

defineProps<{ deviceType?: DeviceType; online?: boolean; fullControl?: boolean; usb?: boolean }>()
</script>

<style scoped lang="scss">
.peer-icon {
  --peer-icon-surface: color-mix(in srgb, var(--md-sys-color-primary) var(--nav-item-highlight, 0%), var(--md-sys-color-surface-container));
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
}
.online-dot,
.login-badge {
  position: absolute;
  inset-inline-end: -4px;
  border-radius: 999px;
  box-shadow: 0 0 0 2px var(--peer-icon-surface);
}
.online-dot {
  bottom: -4px;
  width: 8px;
  height: 8px;
  background: #4caf50;
}
:global(:root.dark .peer-icon .online-dot) {
  background: #66bb6a;
}
.login-badge {
  top: -4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);

  svg {
    width: 8px;
    height: 8px;
  }
}
.usb-badge {
  position: absolute;
  top: -6px;
  inset-inline-end: -7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  color: var(--md-sys-color-on-surface-variant);

  svg {
    width: 11px;
    height: 11px;
  }
}
</style>
