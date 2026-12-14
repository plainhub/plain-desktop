<template>
  <Teleport v-if="isActive" to="#header-start-slot" defer>
    <h1 class="home-title">
      <span class="device-name">{{ app.deviceName }}</span>
      <slot />
    </h1>
  </Teleport>
  <div class="home-sections">
    <HomeSection v-for="group in groups" :key="group.id" :group="group.id" :title="$t(group.titleKey)">
      <template v-for="item in group.items" :key="item.id">
        <FeatureCard v-if="item.sectionType === 'feature'" :to="item.to" :title="$t(item.titleKey)" :count="item.count">
          <template #icon>
            <component :is="item.icon" />
          </template>
          <div v-if="item.showStorageInfo && storage" class="storage-info">
            {{ $t('storage_free_total', { free: formatFileSize(storage.free), total: formatFileSize(storage.total) }) }}
          </div>
        </FeatureCard>

        <CallPhoneCard v-else-if="item.sectionType === 'call_phone'" />
        <HardwareSharingCard v-else-if="item.sectionType === 'hardware_sharing'">
          <template #icon><component :is="item.icon" /></template>
        </HardwareSharingCard>
        <FileIndexCard v-else-if="item.sectionType === 'file_index'" :storage-volumes="storageVolumes" />
        <RemoteAccessCard v-else-if="item.sectionType === 'remote_access'" />
      </template>
    </HomeSection>
  </div>
</template>

<script setup lang="ts">
import { formatFileSize } from '@/lib/format'
import { computed, onActivated, onDeactivated, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { buildQuery } from '@/lib/search'
import { encodeBase64 } from '@/lib/strutil'
import { DriveType } from '@/lib/status'
import { useHomeData } from './home'
import { useHomeFeatureCards } from './useHomeFeatureCards'
import { groupHomeCards } from './home-card-groups'
import HomeSection from './HomeSection.vue'
import CallPhoneCard from './CallPhoneCard.vue'
import HardwareSharingCard from './HardwareSharingCard.vue'
import FeatureCard from './FeatureCard.vue'
import FileIndexCard from './file-index/FileIndexCard.vue'
import RemoteAccessCard from './remote-access/RemoteAccessCard.vue'

const { app } = storeToRefs(useTempStore())
const isActive = ref(false)
onActivated(() => { isActive.value = true })
onDeactivated(() => { isActive.value = false })

const { storageVolumes, storage } = useHomeData()

const filesPath = computed(() => {
  const internalRoot = storageVolumes.value.find((m) => m.driveType === DriveType.INTERNAL_STORAGE)?.mountPoint || ''
  const q = buildQuery([
    { name: 'parent', op: '', value: internalRoot },
    { name: 'type', op: '', value: 'INTERNAL_STORAGE' },
    { name: 'root_path', op: '', value: internalRoot },
  ])
  return `/files?q=${encodeBase64(q)}`
})

const { homeFeatureCards } = useHomeFeatureCards(filesPath)
const groups = computed(() => groupHomeCards(homeFeatureCards.value))
</script>

<style lang="scss" scoped src="./HomeView.scss"></style>
