<template>
  <div class="tauri-tab-bar" :class="{ windows, linux }" :data-tauri-drag-region="customCaption ? '' : null">
    <div class="left-controls">
      <button class="bar-btn" :aria-label="$t('back')" :title="$t('back')" @click="goBack">
        <i-material-symbols:arrow-back-ios-new-rounded />
      </button>
      <button class="bar-btn" :aria-label="$t('menu.forward')" :title="$t('menu.forward')" @click="goForward">
        <i-material-symbols:arrow-forward-ios-rounded />
      </button>
      <button class="bar-btn" :aria-label="$t('refresh')" :title="$t('refresh')" @click="refreshPage">
        <i-material-symbols:refresh-rounded />
      </button>
    </div>

    <div class="tabs-row" :data-tauri-drag-region="customCaption ? '' : null">
      <template v-for="tab in mainStore.tabs" :key="tab.id">
        <v-dropdown v-if="tab.id === 'home'" v-model="homeDeviceMenuOpen" align-left>
          <template #trigger>
            <button
              class="tab-item home"
              :title="$t('device_discovery.change_device')"
              :aria-expanded="homeDeviceMenuOpen"
              @contextmenu="onTabContextMenu($event, tab)"
            >
              <span class="tab-title">{{ homeTabTitle }}</span>
              <DeviceTransportIcon v-if="currentSession" :peer-id="currentSession.id" />
              <span class="tab-switch"><i-material-symbols:keyboard-arrow-down-rounded /></span>
            </button>
          </template>
          <div class="device-menu">
            <div class="card-header">
              <strong>{{ $t('device_discovery.change_device') }}</strong>
              <v-text-button @click="openNearbyDevices">{{ $t('manage_devices') }}</v-text-button>
            </div>
            <div class="popup-grid">
              <button
                v-for="phone in usbPhones"
                :key="'usb-' + phone.id"
                type="button"
                class="card interactive-card device-option"
                @click="requestUsb(phone)"
              >
                <DeviceTransportIcon />
                <span class="device-name">{{ phone.name }}</span>
                <span class="usb-connect">{{ $t('connect') }}</span>
              </button>
              <button
                v-for="device in devices"
                :key="device.id"
                class="card interactive-card device-option"
                type="button"
                :title="device.name"
                :aria-current="device.id === currentDeviceId"
                @click="switchToSession(device.id)"
              >
                <PeerIcon :device-type="device.deviceType" :online="device.online" />
                <span class="device-name">{{ device.name || $t('this_device') }}</span>
                <v-check-circle v-if="device.id === currentDeviceId" checked />
                <span v-if="usbPeerIds.includes(device.id)" class="usb-label">USB</span>
              </button>
            </div>
          </div>
        </v-dropdown>
        <div
          v-else
          class="tab-item"
          :class="{ active: tab.id === mainStore.activeTabId }"
          @click="activateTab(tab)"
          @contextmenu="onTabContextMenu($event, tab)"
        >
          <span class="tab-title">{{ tab.title }}</span>
          <button v-if="tab.closeable" :aria-label="$t('close') + ': ' + tab.title" class="tab-close" @click.stop="closeTab(tab.id)">
            <i-material-symbols:close-small-rounded />
          </button>
        </div>
      </template>
    </div>

    <div class="tab-spacer" data-tauri-drag-region />
    <DesktopUpdateButton v-if="localMode && hasFeature(Capability.APP_UPDATES, app?.capabilities)" class="update-button" />
    <WindowControls v-if="customCaption" :linux="linux" />
  </div>
</template>

<script setup lang="ts">
import DeviceTransportIcon from '@/components/DeviceTransportIcon.vue'

import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useMainStore } from '@/stores/main'
import type { AppTab } from '@/stores/main'
import { loginPeers, findLoginPeer, peerHost } from '@/lib/device/login-peers'
import { sortByName } from '@/lib/array'
import { getRemoteClientId } from '@/lib/device/client-id'
import { showActionError } from '@/hooks/show-action-error'
import { switchDevice } from '@/lib/device/switch-device'
import { useTempStore } from '@/stores/temp'
import { storeToRefs } from 'pinia'
import { pushModal } from '@/components/modal'
import i18n from '@/plugins/i18n'
import { readNativeDevice, type NativeDevice } from '@/lib/device/native-device'
import { useUsbConnection } from '@/hooks/usb-connection'
import { usbPeerIds } from '@/lib/device/usb-route'
import { isLocalMode } from '@/lib/device/local-mode'
import DesktopUpdateButton from '@/views/about/DesktopUpdateButton.vue'
import { Capability } from '@/lib/data'
import { hasFeature } from '@/lib/feature'
import WindowControls from './WindowControls.vue'
import { isLinuxPlatform, isWindowsPlatform } from '@/lib/platform'
import { contextmenu } from '@/components/contextmenu'

const windows = isWindowsPlatform()
const linux = isLinuxPlatform()
const customCaption = windows || linux
const router = useRouter()
const route = useRoute()
const mainStore = useMainStore()
const { app } = storeToRefs(useTempStore())
const homeDeviceMenuOpen = ref(false)
const { usbPhones, requestUsb } = useUsbConnection(homeDeviceMenuOpen)
const localMode = isLocalMode()
const nativeDevice = ref<NativeDevice>()
const currentDeviceId = getRemoteClientId()
const currentSession = computed(() => findLoginPeer(currentDeviceId))

const homeTabTitle = computed(() => {
  const session = currentSession.value
  return (
    app.value?.deviceName
    || session?.name
    || (session ? peerHost(session) : '')
  )
})

const devices = computed(() => {
  const local = localMode ? app.value : nativeDevice.value
  const peers = loginPeers.value.map(peer => ({
    id: peer.id, name: peer.name || peerHost(peer), deviceType: peer.deviceType, online: peer.online,
  }))
  return sortByName([
    ...peers,
    { id: '', name: local?.deviceName ?? '', deviceType: local?.deviceType, online: true },
  ], device => device.name)
})

onMounted(() => {
  window.addEventListener('tauri-open-tab', handleOpenTab)
  // Sync current route on first mount (e.g. page reload)
  const group = (route.meta?.group as string) || ''
  if (group && group !== 'home') {
    const titleKey = group === 'search' ? 'search' : `page_title.${group}`
    const resolved = String((i18n.global as any).t(titleKey))
    mainStore.syncRouteTab(group, resolved !== titleKey ? resolved : group, route.fullPath)
  }
})

onUnmounted(() => {
  window.removeEventListener('tauri-open-tab', handleOpenTab)
})

function activateTab(tab: AppTab) {
  mainStore.setActiveTab(tab.id)
  if (route.fullPath !== tab.path) {
    router.push(tab.path)
  }
}

function closeTab(id: string) {
  const navPath = mainStore.closeTab(id)
  if (navPath != null) {
    router.push(navPath)
  }
}

function closeTabsToRight(id: string) {
  const navPath = mainStore.closeTabsToRight(id)
  if (navPath != null) {
    router.push(navPath)
  }
}

function onTabContextMenu(e: MouseEvent, tab: AppTab) {
  e.preventDefault()
  const idx = mainStore.tabs.findIndex((t) => t.id === tab.id)
  if (idx === -1) return
  if (!mainStore.tabs.slice(idx + 1).some((t) => t.closeable)) return
  contextmenu({
    x: e.clientX,
    y: e.clientY,
    items: [
      {
        label: String(i18n.global.t('close_tabs_to_the_right')),
        onClick: () => closeTabsToRight(tab.id),
      },
    ],
  })
}

function switchToSession(clientId: string) {
  homeDeviceMenuOpen.value = false
  switchDevice(clientId)?.catch(showActionError)
}

watch(homeDeviceMenuOpen, async (open, _, onCleanup) => {
  if (!open || localMode) return
  let active = true
  onCleanup(() => { active = false })
  try {
    const device = await readNativeDevice()
    if (active) nativeDevice.value = device
  } catch (error) {
    console.error('Failed to load local device', error)
  }
})

async function openNearbyDevices() {
  homeDeviceMenuOpen.value = false
  await pushModal((await import('@/views/chat/NearbyView.vue')).default)
}

function handleOpenTab(e: Event) {
  const path = (e as CustomEvent<{ path: string }>).detail.path
  const resolved = router.resolve(path)
  const group = (resolved.meta?.group as string) || ''
  if (group && group !== 'home') {
    const titleKey = `page_title.${group}`
    const title = String((i18n.global as any).t(titleKey))
    mainStore.syncRouteTab(group, title !== titleKey ? title : group, path)
  } else {
    mainStore.openFileTab(path, path)
  }
  router.push(path)
}

function goBack() {
  router.back()
}

function goForward() {
  router.forward()
}

function refreshPage() {
  router.go(0)
}
</script>

<style lang="scss" scoped>
.tauri-tab-bar {
  flex-shrink: 0;
  height: var(--pl-tauri-tab-bar-height, 38px);
  display: flex;
  align-items: center;
  gap: 2px;
  padding-left: 80px; /* leave room for macOS traffic lights */
  padding-right: 8px;
  background: var(--md-sys-color-surface-container);
  -webkit-app-region: drag;
}

.tauri-tab-bar.windows,
.tauri-tab-bar.linux {
  padding-inline: 8px 0;

  .tabs-row {
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tab-spacer {
    min-width: 48px;
  }
}

.left-controls {
  display: flex;
  align-items: center;
  gap: 2px;
  -webkit-app-region: no-drag;
}

.tabs-row {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.bar-btn {
  -webkit-app-region: no-drag;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  cursor: pointer;

  svg {
    width: 16px;
    height: 16px;
  }

  &:hover {
    background: var(--md-sys-color-surface-container-high);
    color: var(--md-sys-color-on-surface);
  }
}

.tab-item {
  background: transparent;
  -webkit-app-region: no-drag;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 6px 0 12px;
  height: 28px;
  border-radius: 6px;
  cursor: pointer;
  max-width: 200px;
  min-width: 40px;
  color: var(--md-sys-color-on-surface-variant);
  transition: background 0.12s;

  &:hover {
    background: var(--md-sys-color-surface-container-high);
  }

  &.active {
    background: var(--md-sys-color-surface-container-highest);
    color: var(--md-sys-color-on-surface);
  }
}

.tab-item.home {
  border: none;
  font: inherit;
  color: var(--md-sys-color-on-surface);
  border-radius: 8px;
  margin-inline-end: 8px;
  padding-inline: 8px;
  gap: 8px;
  background: var(--md-sys-color-surface-container-highest);

  &:hover {
    background: var(--md-sys-color-surface-variant);
  }
}

.tab-item.home .tab-title {
  font-weight: 600;
}

.tab-title {
  font-size: 12px;
  font-weight: 500;
}

.tab-title, .device-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  user-select: none;
  -webkit-user-select: none;
}

.tab-close {
  -webkit-app-region: no-drag;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: none;
  background: transparent;
  border-radius: 50%;
  cursor: pointer;
  color: inherit;
  padding: 0;
  opacity: 0;
  flex-shrink: 0;
  transition: opacity 0.12s, background 0.12s;

  .tab-item:hover & {
    opacity: 0.7;
  }

  &:hover {
    opacity: 1 !important;
    background: var(--md-sys-color-surface-variant);
  }
}

.tab-switch {
  display: inline-flex;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: var(--md-sys-color-primary);
  transition: background 0.12s;

  &:hover {
    background: var(--md-sys-color-surface-variant);
  }
}

.device-menu {
  -webkit-app-region: no-drag;
  .v-text-button { color: var(--md-sys-color-on-surface-variant); }
}

.card.device-option {
  flex-direction: row;
  min-height: 64px;
  border: 0;
  font: inherit;
  font-size: .9375rem;
  cursor: pointer;

  .peer-icon { font-size: 24px; }
  .peer-icon, .check-circle { flex: none; }
  .device-name { text-align: start; }
}

.usb-connect { color: var(--md-sys-color-primary); }

.usb-label {
  position: absolute;
  inset-block-start: 4px;
  inset-inline-end: 4px;
  padding-inline: 4px;
  border-radius: 999px;
  background: var(--md-sys-color-surface-container-highest);
  color: var(--md-sys-color-on-surface-variant);
  font-size: .6875rem;
}

.tab-spacer {
  flex: 1;
  height: 100%;
  -webkit-app-region: drag;
  min-width: 20px;
}

.update-button {
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}
</style>
