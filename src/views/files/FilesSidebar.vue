<template>
  <left-sidebar class="files-sidebar">
    <template #body>
      <ul class="nav">
        <SidebarListItem
          v-for="item in quickLinks"
          :key="item.type"
          :title="item.title"
          :active="item.isChecked"
          @click="openLink(item)"
        >
          <template #start>
            <i-lucide:history v-if="item.type === 'RECENTS'" />
            <i-material-symbols:delete-outline-rounded v-else />
          </template>
          <template v-if="item.type === 'TRASH' && trashCount != null" #end>
            <span class="count">{{ trashCount.toLocaleString() }}</span>
          </template>
        </SidebarListItem>
      </ul>

      <div class="section-title">
        {{ $t('volumes') }}
        <v-icon-button :aria-label="$t('disk_manager')" v-if="hasDiskManager" v-tooltip="$t('disk_manager')" class="sm" @click.stop="openDiskManager">
          <i-material-symbols:settings-outline-rounded />
        </v-icon-button>
      </div>
      <div class="volumes">
        <VolumeCard
          v-for="item in volumeLinks" :key="item.fullPath" :title="item.title" :count="item.count || ''" :data="item"
          :used-percent="item.usedPercent || 0" :percent-class="percentClass(item.usedPercent)" :active="item.isChecked"
          :show-progress="item.showProgress" @click="openLink(item)"
        >
          <template v-if="item.type !== DriveType.APP" #actions>
            <v-icon-button
              :id="'volume-' + item.fullPath" v-tooltip="$t('actions')" :aria-label="`${$t('actions')}: ${item.title}`"
              :aria-expanded="volumeMenuVisible && selectedVolume?.fullPath === item.fullPath" class="sm volume-actions"
              @click.prevent.stop="showVolumeMenu(item)" @keydown.enter.stop @keydown.space.stop
            >
              <i-material-symbols:more-horiz />
            </v-icon-button>
          </template>
        </VolumeCard>
      </div>

      <template v-if="favoriteLinks.length">
        <div class="section-title">{{ $t('favorites') }}</div>
        <ul class="nav">
          <SidebarListItem
            v-for="item in favoriteLinks"
            :key="item.fullPath"
            :title="item.title"
            :active="item.isChecked"
            @click="openLink(item)"
          >
            <template #actions>
              <v-icon-button :aria-label="$t('actions')"
                :id="'favorite-' + item.fullPath" v-tooltip="$t('actions')" class="sm"
                @click.prevent.stop="showFavoriteMenu(item)"
              >
                <i-material-symbols:more-horiz />
              </v-icon-button>
            </template>
          </SidebarListItem>
        </ul>
      </template>

      <ShareLinks v-if="app.access?.includes('FILES')" />

      <v-dropdown-menu v-model="volumeMenuVisible" :anchor="'volume-' + selectedVolume?.fullPath">
        <button type="button" class="dropdown-item" @click="openSetVolumeName(); volumeMenuVisible = false">{{ $t('rename') }}</button>
      </v-dropdown-menu>

      <v-dropdown-menu v-model="favoriteMenuVisible" :anchor="'favorite-' + selectedFavorite?.fullPath">
        <button type="button" class="dropdown-item" @click="openSetFavoriteAlias(); favoriteMenuVisible = false">{{ $t('rename') }}</button>
        <button type="button" class="dropdown-item" @click="removeFavoriteFolder(selectedFavorite!); favoriteMenuVisible = false">
          {{ $t('remove_from_favorites') }}
        </button>
      </v-dropdown-menu>
    </template>
  </left-sidebar>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import ShareLinks from './ShareLinks.vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { Capability } from '@/lib/data'
import { DriveType } from '@/lib/status'
import { hasFeature } from '@/lib/feature'
import VolumeCard from '@/components/storage/VolumeCard.vue'
import DiskManagerModal from '@/components/storage/DiskManagerModal.vue'
import { openModal } from '@/components/modal'
import { useFileTrashCount } from '@/hooks/file-trash'
import { useFilesSidebar } from '@/hooks/files-sidebar'

const trashCount = useFileTrashCount()
const { app } = storeToRefs(useTempStore())
// Disk formatting is served only by backends that declare the DISK_MANAGER
// capability — the entry keys on app.capabilities, never on the device type.
const hasDiskManager = computed(() => hasFeature(Capability.DISK_MANAGER, app.value?.capabilities))

function openDiskManager() {
  openModal(DiskManagerModal)
}

const {
  quickLinks, volumeLinks, favoriteLinks,
  favoriteMenuVisible, selectedFavorite, volumeMenuVisible, selectedVolume,
  openLink, showFavoriteMenu, removeFavoriteFolder, openSetFavoriteAlias, showVolumeMenu, openSetVolumeName, percentClass,
} = useFilesSidebar()
</script>
