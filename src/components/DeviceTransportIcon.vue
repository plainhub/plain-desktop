<template>
  <svg v-if="peerId === undefined || usbPeerIds.includes(peerId)" role="img" aria-label="USB" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 18V4m-2 2 2-3 2 3M12 15l-5-4V9m5 4 5-4V7" />
    <circle cx="7" cy="8" r="1" />
    <circle cx="12" cy="20" r="2" />
  </svg>
</template>

<script setup lang="ts">
import { usbPeerIds } from '@/lib/device/usb-route'

defineProps<{ peerId?: string }>()
</script>
