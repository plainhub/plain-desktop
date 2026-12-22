<template>
  <v-dropdown ref="dropdownRef" v-model="open" :max-height="500" :anchor-rect="mobileSettings ? mobileAnchorRect : undefined">
    <template #trigger>
      <v-icon-button :aria-label="$t('settings')">
        <i-lucide:settings-2  />
      </v-icon-button>
    </template>

    <div :class="{ 'mobile-settings': mobileSettings }">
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
        :id="languageAnchor"
        class="language-trigger"
        :class="{ open: languageOpen }"
        @mouseenter="!mobileSettings && openLanguage()"
        @mouseleave="!mobileSettings && scheduleCloseLanguage()"
      >
        <component
          :is="mobileSettings ? 'button' : 'div'"
          class="dropdown-item language-row"
          :type="mobileSettings ? 'button' : undefined"
          :aria-expanded="mobileSettings ? languageOpen : undefined"
          @click="mobileSettings && (languageOpen = !languageOpen)"
        >
          <i-lucide:globe class="feature-icon" />
          <span>{{ $t('header_actions.language') }}</span>
          <i-lucide:chevron-right class="feature-icon-end" />
        </component>
        <component
          :is="mobileSettings ? 'div' : VDropdownMenu"
          v-if="!mobileSettings || languageOpen"
          v-bind="mobileSettings ? { class: 'language-list' } : { modelValue: languageOpen, anchor: languageAnchor, side: true }"
          @update:model-value="languageOpen = $event"
        >
          <div
            v-for="lang in availableLocales"
            :key="lang.code"
            class="dropdown-item"
            :class="{ selected: lang.code === locale }"
            @click="onLangClick(lang.code)"
          >{{ lang.name }}</div>
        </component>
      </div>

      <component
        :is="mobileSettings ? 'button' : 'div'"
        v-if="!isTauri"
        class="dropdown-item logout-row"
        :type="mobileSettings ? 'button' : undefined"
        @click="logout"
      >
        <i-material-symbols:logout-rounded class="feature-icon" />
        <span>{{ $t('header_actions.logout') }}</span>
      </component>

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

      <div v-if="showAbout" class="dropdown-item" @click="openAbout">
        <i-lucide:info class="feature-icon" />
        <span>{{ $t('menu.about') }}</span>
      </div>
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { ref, computed, inject, useId, onUnmounted, watch } from 'vue'
import VDropdownMenu from '@/components/base/VDropdownMenu.vue'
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
const isPhone = inject('isPhone', ref(false))
const mobileSettings = computed(() => !isTauri && isPhone.value)
const showAbout = isTauri && !isMacPlatform()

function mobileAnchorRect() {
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
const languageAnchor = useId()
const languageOpen = ref(false)
let closeTimer: ReturnType<typeof setTimeout> | undefined

watch(mobileSettings, () => {
  clearTimeout(closeTimer)
  languageOpen.value = false
})

watch(open, (visible) => {
  if (visible) void refetchDeviceStatus()
  else languageOpen.value = false
})

function openLanguage() {
  clearTimeout(closeTimer)
  languageOpen.value = true
}

function scheduleCloseLanguage() {
  closeTimer = setTimeout(() => { languageOpen.value = false }, 120)
}

onUnmounted(() => clearTimeout(closeTimer))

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

.language-trigger {
  .language-row { cursor: default; }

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

.mobile-settings {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: calc(100vw - 32px);
  padding: 8px;
  box-sizing: border-box;
  background-color: var(--md-sys-color-surface-container-lowest);

  .theme-row, .language-trigger, .logout-row {
    border-radius: 16px;
    background-color: var(--md-sys-color-surface-container-low);
  }

  .theme-row {
    width: 100%;
    padding: 8px;
  }

  .language-row, .logout-row {
    box-sizing: border-box;
    width: 100%;
    min-height: 56px;
    border: 0;
    border-radius: 16px;
    color: inherit;
    font: inherit;
    font-size: 0.875rem;
    text-align: start;
    cursor: pointer;
  }

  .language-row {
    background: transparent;
  }

  .language-trigger.open .feature-icon-end {
    transform: rotate(90deg);
  }

  .language-list {
    padding: 0 8px 8px;

    .dropdown-item {
      border-radius: 8px;
    }
  }
}

</style>
