<template>
  <Teleport v-if="router.currentRoute.value.meta.group === 'home'" to="#header-start-slot" defer>
    <HomeDeviceHeader />
  </Teleport>
  <left-sidebar>
    <template #body>
      <ul class="nav">
        <SidebarListItem :title="$t('page_title.home')" :active="activeSection === 'home'" @click="router.push('/')">
          <template #start><i-lucide:home /></template>
        </SidebarListItem>
        <SidebarListItem v-if="local" :title="$t('basic_settings.title')" :active="activeSection === 'basic'" @click="router.push('/settings/basic')">
          <template #start><i-lucide:settings-2 /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('events')" :active="activeSection === 'events'" @click="router.push('/settings/events')">
          <template #start><i-lucide:history /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('session_management.title')" :active="activeSection === 'sessions'" @click="router.push('/settings/sessions')">
          <template #start><i-lucide:monitor-smartphone /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('device_info')" :active="activeSection === 'device-info'" @click="router.push('/settings/device-info')">
          <template #start>
            <i-lucide:smartphone />
          </template>
        </SidebarListItem>
        <template v-if="tempStore.app?.developerMode">
          <SidebarListItem :title="$t('developer.prefs')" :active="activeSection === 'prefs'" @click="router.push('/settings/prefs')">
            <template #start>
              <i-lucide:archive />
            </template>
          </SidebarListItem>
          <SidebarListItem :title="$t('developer.database')" :active="activeSection === 'database'" @click="router.push('/settings/database')">
            <template #start>
              <i-lucide:database />
            </template>
          </SidebarListItem>
        </template>
        <SidebarListItem :title="$t('developer.logs')" :active="activeSection === 'logs'" @click="router.push('/settings/logs')">
          <template #start>
            <i-lucide:scroll-text />
          </template>
        </SidebarListItem>
        <SidebarListItem :title="$t('media_exclusions.title')" :active="activeSection === 'excluded-dirs'" @click="router.push('/settings/excluded-dirs')">
          <template #start><i-lucide:folder /></template>
        </SidebarListItem>
        <SidebarListItem :title="$t('customize_ui')" :active="activeSection === 'customize-ui'" @click="router.push('/settings/customize-ui')">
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
import router from '@/plugins/router'
import { useTempStore } from '@/stores/temp'
import HomeDeviceHeader from './HomeDeviceHeader.vue'

const tempStore = useTempStore()

const local = computed(() => {
  void router.currentRoute.value
  return isLocalMode()
})

const activeSection = computed(() => {
  const path = router.currentRoute.value.path
  return path === '/' ? 'home' : path.slice('/settings/'.length)
})
</script>
