<template>
  <div v-if="showDisconnectBanner" class="top-error">
    {{ $t('fix_disconnect_tips') }}
  </div>
  <router-view />
  <NavigationProgress />
  <WebLoginRequests v-if="nativeApp" />
  <Teleport to="body">
    <modal-container />
    <div v-if="tapPhoneMessage" v-click-away="closeTapPhone" class="tap-phone-container" @click="closeTapPhone">
      <div>
        {{ tapPhoneMessage }}
      </div>
      <TouchPhone />
    </div>
  </Teleport>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { useLightboxRoute } from '@/hooks/lightbox-route'
import { useAppSocket } from '@/hooks/app-socket'
import { useAppSubscriptions } from '@/hooks/app-subscriptions'
import { openWindow, setWindowDeviceName } from '@/lib/api/tauri-window'
import { updateDocumentTitle } from '@/plugins/router'
import { findLoginPeer, loginPeers, peerHost } from '@/lib/device/login-peers'
import { getRemoteClientId } from '@/lib/device/client-id'
import { isLocalMode } from '@/lib/device/local-mode'
import { useChatStore } from '@/stores/chat'
import { startLocalPeerData } from '@/lib/peer/local-peer-data'
import { startLocalClipboardData } from '@/lib/peer/local-clipboard-data'
import { useDeviceDiscovery } from './hooks/use-device-discovery'
import { useTempStore } from '@/stores/temp'
import { storeToRefs } from 'pinia'
import NavigationProgress from '@/components/NavigationProgress.vue'
import WebLoginRequests from '@/components/WebLoginRequests.vue'
import { useFileIndexSetupPrompt } from '@/hooks/file-index-setup'
import { managedPeerFailure } from '@/lib/api/gql-client'
import { pushModal } from '@/components/modal'

useLightboxRoute()

const nativeApp = __IS_TAURI__
if (nativeApp) useFileIndexSetupPrompt()
else watch(managedPeerFailure, async (failure) => {
  if (!failure) return
  const { default: dialog } = await import('@/components/ManagedPeerUnavailable.vue')
  if (failure === managedPeerFailure.value && getRemoteClientId() === failure.peerId) {
    await pushModal(dialog, { peerName: failure.peerName, originName: failure.originName })
  }
})

const { showDisconnectBanner, tapPhoneMessage, closeTapPhone } = useAppSocket()
useAppSubscriptions()
// Initialize the device pairing listener (and global incoming-request modal) early
// so pairing requests are handled even if the user never opens the Nearby modal.
useDeviceDiscovery()
useChatStore()
if (isLocalMode()) {
  startLocalPeerData()
  startLocalClipboardData()
}
const { app } = storeToRefs(useTempStore())

function onKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'N') {
    e.preventDefault()
    openWindow('/')
  }
}

// Keep the dock right-click menu label up to date for this window.
// Device switches always go through a page reload, so reading the bound
// clientId once per login-peers change is enough.
watch(
  [loginPeers, () => app.value?.deviceName],
  ([peers]) => {
    const session = peers.find((s) => s.id === getRemoteClientId())
    const name = isLocalMode()
      ? (app.value?.deviceName || 'PlainApp')
      : (session?.name || (session ? peerHost(session) : '') || 'PlainApp')
    setWindowDeviceName(name)
    updateDocumentTitle()
  },
  { immediate: true },
)

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  const peerId = nativeApp && getRemoteClientId()
  if (peerId && !findLoginPeer(peerId)) {
    const { default: dialog } = await import('@/components/ManagedPeerUnavailable.vue')
    await pushModal(dialog)
  }
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.top-error {
  background-color: var(--md-sys-color-error);
  color: var(--md-sys-color-on-error);
  padding: 8px;
  font-size: 0.8rem;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
