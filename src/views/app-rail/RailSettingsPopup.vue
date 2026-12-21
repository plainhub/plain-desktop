<template>
  <v-dropdown v-model="open" :max-height="500">
    <template #trigger>
      <v-icon-button :aria-label="$t('settings')">
        <i-lucide:settings-2  />
      </v-icon-button>
    </template>

    <div class="theme-row">
      <theme-changer />
      <div v-if="batteryLevel != null" class="popup-battery">
        <svg class="popup-battery-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="1" y="6.5" width="18" height="11" rx="2" ry="2" />
          <line x1="23" y1="10" x2="23" y2="14" />
          <rect x="2.5" y="8" :width="14 * (batteryLevel / 100)" height="8" rx="1" fill="currentColor" stroke="none" />
        </svg>
        <span class="popup-battery-pct">{{ batteryLevel }}%</span>
      </div>
    </div>

    <div
      class="dropdown-item language-trigger"
      :class="{ open: languageOpen }"
      @mouseenter="openLanguage"
      @mouseleave="scheduleCloseLanguage"
    >
      <i-lucide:globe class="feature-icon" />
      <span>{{ $t('header_actions.language') }}</span>
      <i-lucide:chevron-right class="feature-icon-end" />
      <teleport to="body">
        <div
          v-if="languageOpen"
          class="language-menu"
          :style="languageMenuStyle"
          @mouseenter="cancelCloseLanguage"
          @mouseleave="scheduleCloseLanguage"
        >
          <div
            v-for="lang in availableLocales"
            :key="lang.code"
            class="dropdown-item language-item"
            :class="{ selected: lang.code === locale }"
            @click="onLangClick(lang.code)"
          >
            <span>{{ lang.name }}</span>
          </div>
        </div>
      </teleport>
    </div>

    <div v-if="!isTauri" class="dropdown-item" @click="logout">
      <i-material-symbols:logout-rounded class="feature-icon" />
      <span>{{ $t('header_actions.logout') }}</span>
    </div>

    <div v-if="popupFeatures.length" class="popup-features">
      <router-link
        v-for="feat in popupFeatures"
        :key="feat.id"
        :to="lastRoute(feat.defaultPath, feat.group)"
        class="card popup-feature"
        @click="open = false"
      >
        <component :is="feat.icon" class="feature-icon" />
        <span>{{ $t(feat.titleKey) }}</span>
      </router-link>
    </div>

    <div v-if="showAbout" class="dropdown-item" @click="openAbout">
      <i-lucide:info class="feature-icon" />
      <span>{{ $t('menu.about') }}</span>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onUnmounted, watch } from 'vue'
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
const isTauri = __IS_TAURI__
const showAbout = isTauri && !isMacPlatform()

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
watch(open, (v) => { if (v) void refetchDeviceStatus() })

const languageOpen = ref(false)
const languageTriggerRef = ref<HTMLElement | null>(null)
const languageMenuStyle = ref<Record<string, string>>({ position: 'fixed', visibility: 'hidden' })
let closeTimer: ReturnType<typeof setTimeout> | null = null

function positionLanguageMenu() {
  const trigger = languageTriggerRef.value
  if (!trigger) return
  const rect = trigger.getBoundingClientRect()
  const MENU_WIDTH = 240
  const GAP = 4
  const ITEM_HEIGHT = 40
  const MENU_PADDING = 8
  const MENU_MAX_HEIGHT = 320
  const VIEWPORT_MARGIN = 8
  const vh = window.innerHeight
  const estimatedMenuHeight = Math.min(
    MENU_MAX_HEIGHT,
    availableLocales.value.length * ITEM_HEIGHT + MENU_PADDING,
  )
  const left = Math.min(window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN, rect.right + GAP)
  let top
  if (rect.top + estimatedMenuHeight + VIEWPORT_MARGIN <= vh) {
    top = rect.top
  } else {
    top = Math.max(VIEWPORT_MARGIN, rect.bottom - estimatedMenuHeight)
  }
  languageMenuStyle.value = {
    position: 'fixed',
    top: `${top}px`,
    left: `${Math.max(VIEWPORT_MARGIN, left)}px`,
    width: `${MENU_WIDTH}px`,
    visibility: 'visible',
    zIndex: '10000',
  }
}

function openLanguage(e: MouseEvent) {
  if (closeTimer) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
  languageTriggerRef.value = e.currentTarget as HTMLElement
  languageOpen.value = true
  void nextTick(() => positionLanguageMenu())
}

function scheduleCloseLanguage() {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = setTimeout(() => {
    languageOpen.value = false
    closeTimer = null
  }, 120)
}

function cancelCloseLanguage() {
  if (closeTimer) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
}

function onLangClick(code: string) {
  languageOpen.value = false
  open.value = false
  void handleLocaleSwitch(code)
}

const logoutSession = useBrowserLogout()
async function logout() {
  open.value = false
  await logoutSession()
}

onUnmounted(() => {
  if (closeTimer) clearTimeout(closeTimer)
})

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
  box-sizing: border-box;
  width: min(256px, 100vw - 32px);
  padding: 16px 16px 8px;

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

.popup-features {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 8px 8px 16px;
}

.card.popup-feature {
  justify-content: center;
  align-items: center;
  gap: 8px;
  padding: 16px 8px;
  background: color-mix(in srgb, var(--md-sys-color-secondary-container) 16%, var(--md-sys-color-surface-container));
  font-size: 0.875rem;
  font-weight: 500;
  text-align: center;
  text-decoration: none;

  .feature-icon {
    width: 24px;
    height: 24px;
    color: var(--md-sys-color-primary);
  }

  &:hover {
    background: var(--md-sys-color-primary-container);
  }
}

.language-trigger {
  cursor: default;

  .feature-icon-end {
    margin-left: auto;
    width: 20px;
    height: 20px;
    color: var(--md-sys-color-on-surface-variant);
  }

  &.open {
    background-color: var(--md-sys-color-surface-variant);
  }
}

</style>

<style lang="scss">
.language-menu {
  background: var(--md-sys-color-surface-container);
  border-radius: var(--pl-shape-l);
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.18);
  padding: 4px 0;
  max-height: 320px;
  overflow-y: auto;

  .dropdown-item.language-item {
    padding: 8px 16px;
  }
}
</style>
