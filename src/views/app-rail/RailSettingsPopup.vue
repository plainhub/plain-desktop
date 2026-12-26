<template>
  <v-dropdown ref="dropdownRef" v-model="open" :max-height="500" :anchor-rect="bottomRail ? railAnchorRect : undefined">
    <template #trigger>
      <v-icon-button :aria-label="$t('settings')">
        <i-lucide:settings-2  />
      </v-icon-button>
    </template>

    <div class="settings-popup">
      <div class="theme-row">
        <theme-changer />
        <div v-if="batteryLevel != null" class="popup-battery">
          <svg aria-hidden="true" class="popup-battery-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="1" y="6.5" width="18" height="11" rx="2" ry="2" />
            <line x1="23" y1="10" x2="23" y2="14" />
            <rect x="2.5" y="8" :width="14 * (batteryLevel / 100)" height="8" rx="1" fill="currentColor" stroke="none" />
          </svg>
          <span class="popup-battery-pct">{{ batteryLevel }}%</span>
        </div>
      </div>

      <div class="language-card">
        <button
          type="button"
          class="dropdown-item settings-row"
          :aria-expanded="languageOpen"
          @click="languageOpen = !languageOpen"
        >
          <i-lucide:globe class="feature-icon" />
          <span>{{ $t('header_actions.language') }}</span>
          <i-lucide:chevron-right class="feature-icon-end" />
        </button>
        <div v-if="languageOpen" class="language-list">
          <button
            v-for="lang in availableLocales"
            :key="lang.code"
            type="button"
            class="dropdown-item"
            :class="{ selected: lang.code === locale }" :aria-pressed="lang.code === locale"
            @click="onLangClick(lang.code)"
          >{{ lang.name }}</button>
        </div>
      </div>

      <button v-if="!isTauri" type="button" class="dropdown-item settings-row" @click="logout">
        <i-material-symbols:logout-rounded class="feature-icon" />
        <span>{{ $t('header_actions.logout') }}</span>
      </button>

      <div v-if="popupFeatures.length" class="popup-grid">
        <router-link
          v-for="feat in popupFeatures"
          :key="feat.id"
          :to="lastRoute(feat.defaultPath, feat.group)"
          class="card interactive-card popup-feature"
          @click="open = false"
        >
          <component :is="feat.icon" class="feature-icon" />
          <span>{{ $t(feat.titleKey) }}</span>
        </router-link>
      </div>

      <button v-if="showAbout" type="button" class="dropdown-item settings-row" @click="openAbout">
        <i-lucide:info class="feature-icon" />
        <span>{{ $t('menu.about') }}</span>
      </button>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { ref, computed, inject, watch } from 'vue'
import type VDropdown from '@/components/base/VDropdown.vue'
import { useRouter } from 'vue-router'
import { useTempStore } from '@/stores/temp'
import { useMainStore } from '@/stores/main'
import { storeToRefs } from 'pinia'
import { getAvailableFeatures, type Feature } from './features'
import { isMacPlatform } from '@/lib/platform'
import { openAboutWindow } from '@/lib/api/tauri-window'
import { useBrowserLogout } from '@/composables/useBrowserLogout'
import { useLocaleSwitch } from '@/composables/useLocaleSwitch'
import ThemeChanger from '@/components/ThemeChanger.vue'
import { initQuery, deviceStatusGQL } from '@/lib/api/query'

const { app } = storeToRefs(useTempStore())
const store = useMainStore()
const router = useRouter()
const open = ref(false)
const dropdownRef = ref<InstanceType<typeof VDropdown> | null>(null)
const isTauri = __IS_TAURI__
const bottomRail = inject('isTablet', ref(false))
const showAbout = isTauri && !isMacPlatform()

function railAnchorRect() {
  return dropdownRef.value!.trigger!.closest('.app-rail')!.getBoundingClientRect()
}

const { locale, availableLocales, handleLocaleSwitch } = useLocaleSwitch()

// Battery badge comes from the lightweight deviceStatus query (null = no
// battery, e.g. desktops/NAS — then the badge is hidden). App.battery no
// longer exists; status lives in DeviceStatus only.
const batteryLevel = ref<number | null>(null)
const { refetch: refetchDeviceStatus } = initQuery({
  handle: (data: any, error: string) => {
    if (error) return
    batteryLevel.value = data?.deviceStatus?.batteryLevel ?? null
  },
  document: deviceStatusGQL,
})
const languageOpen = ref(false)

watch(open, (visible) => {
  if (visible) void refetchDeviceStatus()
  else languageOpen.value = false
})

function onLangClick(code: string) {
  open.value = false
  void handleLocaleSwitch(code)
}

const logoutSession = useBrowserLogout()
async function logout() {
  open.value = false
  await logoutSession()
}

const popupFeatures = computed<Feature[]>(() => {
  const available = getAvailableFeatures(app.value?.capabilities)
  return available.filter((f) => !store.railFeatures.includes(f.id))
})

function openAbout() {
  open.value = false
  void openAboutWindow()
}

function lastRoute(defaultPath: string, group: string) {
  try {
    const saved = store.lastRoutes[group]
    if (!saved) return defaultPath
    const resolved = router.resolve(saved)
    const g = (resolved.meta?.group || '') as string
    return g === group ? saved : defaultPath
  } catch {
    return defaultPath
  }
}
</script>

<style lang="scss" scoped>
.theme-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;

  .theme-changer {
    flex: 1;
    min-width: 0;
    margin: 0;
  }

  :deep(.button-group) {
    display: flex;
    height: 44px;
    padding: 4px;
    gap: 4px;

    button {
      padding: 0;
    }

    svg {
      width: 20px;
      height: 20px;
    }
  }
}

.popup-battery {
  display: flex;
  align-items: center;
  gap: 4px;
}

.popup-battery-svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--md-sys-color-primary);
}

.popup-battery-pct {
  font-size: 0.8125rem;
}

.card.popup-feature {
  justify-content: center;
  font-size: 0.875rem;
  font-weight: 500;
  text-align: center;
  text-decoration: none;

  .feature-icon {
    width: 24px;
    height: 24px;
    color: var(--md-sys-color-primary);
  }
}

.settings-popup {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(256px, calc(100vw - 32px));
  padding: 8px;
  box-sizing: border-box;
  background-color: var(--md-sys-color-surface-container-lowest);
}

@media (max-width: 480px) {
  .settings-popup { width: calc(100vw - 32px); }
}

.theme-row, .language-card, .settings-row {
  border-radius: 16px;
  background-color: var(--md-sys-color-surface-container-low);
}

.settings-row {
  box-sizing: border-box;
  width: 100%;
  min-height: 56px;
  border: 0;
  color: inherit;
  font-family: inherit;
  text-align: start;
}

.feature-icon-end {
  margin-inline-start: auto;
  width: 20px;
  height: 20px;
  color: var(--md-sys-color-on-surface-variant);
}

.settings-row[aria-expanded="true"] .feature-icon-end {
  transform: rotate(90deg);
}

.language-list {
  padding: 0 8px 8px;

  .dropdown-item {
    border-radius: 8px;
  }
}
</style>
