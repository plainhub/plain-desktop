<template>
  <div class="grids">
    <template v-for="item in homeFeatureCards" :key="item.id">
      <FeatureCard v-if="item.sectionType === 'feature'" :to="item.to" :title="$t(item.titleKey)" :count="item.count">
        <template #icon>
          <component :is="item.icon" />
        </template>
        <div v-if="item.showStorageInfo && storage" class="storage-info">
          {{ $t('storage_free_total', { free: formatFileSize(storage.free), total: formatFileSize(storage.total) }) }}
        </div>
      </FeatureCard>

      <CallPhoneCard v-else-if="item.sectionType === 'call_phone'" />
      <FeatureCard v-else-if="item.sectionType === 'terminal'" to="/terminal" :title="$t('page_title.terminal')">
        <template #icon><i-lucide:terminal /></template>
      </FeatureCard>
      <FileIndexCard v-else-if="item.sectionType === 'file_index'" :storageVolumes="storageVolumes" />
      <RemoteAccessCard v-else-if="item.sectionType === 'remote_access'" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { formatFileSize } from '@/lib/format'
import { computed } from 'vue'
import { buildQuery } from '@/lib/search'
import { encodeBase64 } from '@/lib/strutil'
import { DriveType } from '@/lib/status'
import { useHomeData } from './home'
import { useHomeFeatureCards } from './useHomeFeatureCards'
import CallPhoneCard from './CallPhoneCard.vue'
import FeatureCard from './FeatureCard.vue'
import FileIndexCard from './file-index/FileIndexCard.vue'
import RemoteAccessCard from './remote-access/RemoteAccessCard.vue'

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
</script>

<style lang="scss" scoped src="./HomeView.scss"></style>
