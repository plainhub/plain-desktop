<template>
  <left-sidebar>
    <template #body>
      <ul class="nav">
        <SidebarListItem v-if="local" :title="$t('basic_settings.title')" :active="activeSection === 'basic'" @click="navigate('/settings/basic')">
          <template #start><i-lucide:settings-2 /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('events')" :active="activeSection === 'events'" @click="navigate('/settings/events')">
          <template #start><i-lucide:history /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('session_management.title')" :active="activeSection === 'sessions'" @click="navigate('/settings/sessions')">
          <template #start><i-lucide:monitor-smartphone /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('device_info')" :active="activeSection === 'device-info'" @click="navigate('/settings/device-info')">
          <template #start>
            <i-lucide:smartphone />
          </template>
        </SidebarListItem>
        <SidebarListItem v-if="tempStore.app?.debug || tempStore.app?.developerMode" :title="$t('developer.prefs')" :active="activeSection === 'prefs'" @click="navigate('/settings/prefs')">
          <template #start>
            <i-lucide:archive />
          </template>
        </SidebarListItem>
        <SidebarListItem v-if="tempStore.app?.debug || tempStore.app?.developerMode" :title="$t('developer.database')" :active="activeSection === 'database'" @click="navigate('/settings/database')">
          <template #start>
            <i-lucide:database />
          </template>
        </SidebarListItem>
        <SidebarListItem :title="$t('developer.logs')" :active="activeSection === 'logs'" @click="navigate('/settings/logs')">
          <template #start>
            <i-lucide:scroll-text />
          </template>
        </SidebarListItem>
        <SidebarListItem :title="$t('media_exclusions.title')" :active="activeSection === 'excluded-dirs'" @click="navigate('/settings/excluded-dirs')">
          <template #start><i-lucide:folder /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('customize_ui')" :active="activeSection === 'customize-ui'" @click="navigate('/settings/customize-ui')">
          <template #start>
            <i-lucide:layout-list />
          </template>
        </SidebarListItem>
      </ul>
    </template>
  </left-sidebar>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { isLocalMode } from '@/lib/device/local-mode'
import router, { replacePath } from '@/plugins/router'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'

const mainStore = useMainStore()
const tempStore = useTempStore()

const local = computed(() => {
  void router.currentRoute.value
  return isLocalMode()
})

const activeSection = computed(() => {
  const path = router.currentRoute.value.path
  if (path === '/settings/basic') return 'basic'
  if (path.startsWith('/settings/events')) return 'events'
  if (path.startsWith('/settings/sessions')) return 'sessions'
  if (path.startsWith('/settings/device-info')) return 'device-info'
  if (path.startsWith('/settings/prefs')) return 'prefs'
  if (path.startsWith('/settings/database')) return 'database'
  if (path.startsWith('/settings/logs')) return 'logs'
  if (path.startsWith('/settings/excluded-dirs')) return 'excluded-dirs'
  if (path.startsWith('/settings/customize-ui')) return 'customize-ui'
  return ''
})

function navigate(path: string) {
  replacePath(mainStore, path)
}
</script>
