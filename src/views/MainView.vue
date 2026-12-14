<template>
  <div class="main-view-root">
    <tauri-tab-bar v-if="isTauri" />
    <v-modal v-if="errorMessage" @close="errorMessage = ''">
      <template #headline>{{ $t('error') }}</template>
      <template #content>{{ $t(errorMessage) }}</template>
      <template #actions>
        <v-filled-button @click="errorMessage = ''">{{ $t('ok') }}</v-filled-button>
      </template>
    </v-modal>
    <div class="layout">
      <header id="header">
        <section class="start">
          <v-icon-button
            v-if="hasLeftSidebar || globalSearch" v-tooltip="$t(sidebarCollapsed ? 'open' : 'close')"
            :aria-label="$t(sidebarCollapsed ? 'open' : 'close')" :aria-expanded="!sidebarCollapsed"
            class="sidebar-toggle" @click.prevent="globalSearch ? searchSidebarCollapsed = !searchSidebarCollapsed : toggleSidebar()">
            <i-material-symbols:left-panel-open-outline-rounded v-if="sidebarCollapsed" />
            <i-material-symbols:left-panel-close-outline-rounded v-else />
          </v-icon-button>
          <h1 v-if="appReady && route.meta.group === 'terminal'" class="terminal-title">{{ $t('page_title.terminal') }}</h1>
          <div id="header-start-slot"></div>
        </section>
        <section class="end">
          <div id="header-end-slot"></div>
          <HeaderSearch
            v-if="route.meta.group !== 'screen_mirror' && (showHeaderSearch || appReady)"
            :global-search="globalSearch" :global-keyword="globalKeyword" :global-only="globalSearchOnly" :enable-global-search="enableGlobalSearch"
            :placeholder="$route.meta.group === 'files' ? '' : $t('search')" @global-search="submitGlobalSearch">
            <template #start><SearchDeviceDropdown :search="search" /></template>
          </HeaderSearch>
          <DesktopUpdateButton v-if="localMode && hasFeature(Capability.APP_UPDATES, app?.capabilities)" />
        </section>
      </header>
      <app-rail />
      <div class="page-content">
        <!-- The cache key $route.meta.group is mainly used for MediaSidebar, otherwise the component will be cached totally. -->
        <router-view v-if="appReady" v-slot="{ Component }" name="LeftSidebar">
          <keep-alive :max="20">
            <component :is="Component" :key="$route.meta.group" />
          </keep-alive>
        </router-view>
        <!-- Mobile sidebar backdrop -->
        <div
          v-if="hasLeftSidebar && appReady" class="sidebar-backdrop"
          :class="{ visible: !sidebarCollapsed && isTablet }" @click="globalSearch ? searchSidebarCollapsed = true : store.miniSidebar = true"></div>
        <LayoutPanel as="main" v-if="appReady" class="main" :class="'main-' + ($route.meta.className || 'default')">
          <router-view v-slot="{ Component }" name="LeftSidebar2">
            <keep-alive :max="12">
              <component :is="Component" :key="getSidebar2CacheKey()" />
            </keep-alive>
          </router-view>
          <router-view v-slot="{ Component }">
            <keep-alive exclude="NoteEditView,GlobalSearchView" :max="10">
              <component :is="Component" :key="pageKey" />
            </keep-alive>
          </router-view>
        </LayoutPanel>
        <div v-if="!appReady" class="page-loading">
          <v-circular-progress indeterminate />
        </div>
      </div>
      <div v-if="appReady" class="quick-actions">
        <v-icon-button
          v-for="action in quickActions"
          :key="action.id"
          v-tooltip="$t(action.tooltipKey)"
          class="q-action"
          toggle
          :class="{ selected: store.quick === action.id, uploading: action.id === 'upload' && hasActiveUploads }"
          @click="toggleQuick(action.id)"
        >
          <span v-if="action.id === 'upload'" class="upload-action-icon">
            <component :is="action.icon" />
          </span>
          <component :is="action.icon" v-else />
        </v-icon-button>
        <div v-show="store.quick" class="drag-indicator" @mousedown="resizeWidth">
          <i-material-symbols:drag-indicator />
        </div>
      </div>
      <transition name="width">
        <div
          v-if="appReady" v-show="store.quick" class="quick-content layout-panel"
          :style="{ width: store.quickContentWidth + 'px' }">
          <file-tasks v-show="store.quick === 'upload'" />
          <audio-player v-show="store.quick === 'audio'" />
          <p-notifications v-if="!localMode && hasNotifications" v-show="store.quick === 'notification'" />
          <local-notifications v-if="localMode && hasNotifications" v-show="store.quick === 'notification'" />
          <local-clipboard v-if="localMode && hasClipboard" v-show="store.quick === 'clipboard'" />
          <p-clipboard v-if="!localMode && hasClipboard" v-show="store.quick === 'clipboard'" />
          <pomodoro-timer v-if="hasPomodoro" v-show="store.quick === 'pomodoro'" />
          <bookmark-list v-show="store.quick === 'bookmark'" />
        </div>
      </transition>
      <lightbox />
    </div>
  </div>
</template>

<script setup lang="ts">
import { mainPageKey } from '@/lib/page-key'
import { provideFileAudio } from '@/hooks/file-audio'
import { beginFilePlayback } from '@/hooks/audio-player'
import { resolveFileUrlByPath } from '@/lib/api/file'
import { useTempStore } from '@/stores/temp'
import { getGraphqlContextKey } from '@/lib/api/gql-client'
import LayoutPanel from '@/components/LayoutPanel.vue'
import { computed, inject, provide, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import DesktopUpdateButton from '@/views/about/DesktopUpdateButton.vue'
import { Capability } from '@/lib/data'
import { hasFeature } from '@/lib/feature'
import HeaderSearch from '@/components/HeaderSearch.vue'
import SearchDeviceDropdown from '@/views/search/SearchDeviceDropdown.vue'
import BookmarkList from '@/views/bookmarks/BookmarkList.vue'
import PNotifications from '@/views/notifications/PNotifications.vue'
import LocalNotifications from '@/views/notifications/LocalNotifications.vue'
import PClipboard from '@/views/clipboard/PClipboard.vue'
import LocalClipboard from '@/views/clipboard/LocalClipboard.vue'
import PomodoroTimer from '@/views/pomodoro/PomodoroTimer.vue'
import { buildQuickActions } from '@/views/main-view-quick-actions'
import { useMainView } from '@/hooks/main-view'
import { provideMediaFacets } from '@/hooks/media-facets'
import { globalSearchKey, useGlobalSearch } from '@/hooks/global-search'
import { searchDomains } from '@/lib/api/global-search'

const isTablet = inject('isTablet')
const isTauri = __IS_TAURI__

const {
  store, app, appReady, errorMessage,
  hasTasks, hasActiveUploads, hasLeftSidebar, showHeaderSearch, localMode,
  toggleSidebar, toggleQuick, getSidebar2CacheKey, resizeWidth,
} = useMainView()

const temp = useTempStore()
const fileAudio = provideFileAudio((path, size, owner) => resolveFileUrlByPath(owner, temp.urlTokenKey, path, size), beginFilePlayback)
watch(getGraphqlContextKey, fileAudio.reset)

const { t } = useI18n()
const route = useRoute()
const pageKey = computed(() => mainPageKey(route, temp.urlTokenKey))
provideMediaFacets(() => route.meta.group)
const router = useRouter()
const search = useGlobalSearch(app, () => t('device_discovery.local'))
const globalSearch = computed(() => route.name === 'search')
const globalKeyword = computed(() => globalSearch.value && typeof route.query.keyword === 'string' ? route.query.keyword : '')
const pageSearchDomain = computed(() => searchDomains.find((domain) => domain === route.meta.group))
const globalSearchOnly = computed(() => globalSearch.value || route.meta.group === 'home' || !showHeaderSearch.value)
const enableGlobalSearch = computed(() => appReady.value && (globalSearchOnly.value || pageSearchDomain.value !== undefined))
const searchSidebarCollapsed = ref(false)
const sidebarCollapsed = computed(() => globalSearch.value ? searchSidebarCollapsed.value : store.miniSidebar)
provide(globalSearchKey, { search, sidebarCollapsed: searchSidebarCollapsed })

let pendingSearch: { path: string } | undefined
function submitGlobalSearch(text: string) {
  const keyword = text.trim()
  if (!keyword && !globalSearch.value) return
  const location = { name: 'search', query: globalSearch.value
    ? { ...route.query, keyword: keyword || undefined }
    : { keyword, type: pageSearchDomain.value } }
  const pending = { path: router.resolve(location).fullPath }
  if (pending.path === route.fullPath) {
    search.submit(keyword)
    return
  }
  pendingSearch = pending
  void (globalSearch.value ? router.replace(location) : router.push(location)).finally(() => {
    if (pendingSearch === pending) pendingSearch = undefined
  })
}

watch(globalSearch, (active, previous) => {
  if (active) searchSidebarCollapsed.value = store.miniSidebar
  else if (previous) search.reset()
}, { immediate: true })

watch([globalSearch, globalKeyword, () => route.query.type], ([active, keyword, type]) => {
  if (!active) return
  search.domain.value = searchDomains.find((domain) => domain === type) ?? 'all'
  const foreground = pendingSearch?.path === route.fullPath
  if (foreground || search.request.value?.text !== keyword) search.submit(keyword)
}, { immediate: true })

const quickActions = computed(() =>
  buildQuickActions({ hasTasks: hasTasks.value, quick: store.quick, localMode, capabilities: app.value?.capabilities }),
)

// A quick action may only render when its panel is mounted below — the
// quick-panels source test locks this pairing.
const hasNotifications = computed(() => quickActions.value.some((action) => action.id === 'notification'))
const hasClipboard = computed(() => quickActions.value.some((action) => action.id === 'clipboard'))
const hasPomodoro = computed(() => quickActions.value.some((action) => action.id === 'pomodoro'))
</script>

<style lang="scss" scoped>
.main-view-root {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}

.layout {
  display: grid;
  grid-template-areas:
    'rail head quick-actions quick-content'
    'rail page-content quick-actions quick-content';
  grid-template-columns: auto 1fr auto auto;
  grid-template-rows: auto 1fr;
  flex: 1;
  min-height: 0;

}

.page-content {
  grid-area: page-content;
  display: flex;
  min-height: 0;
  position: relative;
}

.quick-actions {
  display: flex;
  flex-direction: column;
  height: 100%;
  position: relative;
  width: 56px;
  grid-area: quick-actions;

  .q-action {
    margin: 8px;

    &.uploading {
      color: var(--md-sys-color-primary);

      .upload-action-icon {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;

        &::before {
          content: '';
          position: absolute;
          width: 28px;
          height: 28px;
          border-radius: 50%;
          border: 2px solid transparent;
          border-top-color: var(--md-sys-color-primary);
          border-right-color: var(--md-sys-color-primary);
          animation: upload-ring-spin 0.85s linear infinite;
        }
      }
    }
  }

  .drag-indicator {
    align-self: center;
    margin-top: auto;
    margin-bottom: auto;
    cursor: col-resize;
  }
}

@keyframes upload-ring-spin {
  to {
    transform: rotate(360deg);
  }
}

.quick-content {
  grid-area: quick-content;
  overflow: hidden;
  min-height: 0;
}

#header {
  align-items: center;
  height: var(--pl-top-app-bar-height);
  grid-area: head;
  inset: 0 0 auto 0;
  display: flex;
  box-sizing: border-box;
  color: var(--md-sys-color-on-surface);

  .start {
    margin-inline-start: 8px;
    flex: 1;
    box-sizing: border-box;
    overflow: auto;
    scroll-behavior: smooth;
    display: flex;
    align-items: center;
    /* Hide the scrollbars */
    scrollbar-width: none;
    /* Firefox */
    -ms-overflow-style: none;

    /* Internet Explorer/Edge */
    &::-webkit-scrollbar {
      display: none;
      /* Chrome/Safari/Opera */
    }
  }

  .end {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
    margin-inline-end: 8px;
  }

  .terminal-title {
    margin: 0;
    font-size: 1rem;
    white-space: nowrap;
  }

  #header-start-slot,
  #header-end-slot {
    display: contents;
  }
}

@media (max-width: 768px) {
  .layout {
    grid-template-areas:
      'head'
      'page-content'
      'rail';
    grid-template-columns: 1fr;
    grid-template-rows: auto 1fr auto;
  }
}
</style>
