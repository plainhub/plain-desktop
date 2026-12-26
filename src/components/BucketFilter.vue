<template>
  <div v-if="sortedBuckets.length" class="section-title">
    {{ $t('folders') }}
    <v-icon-button :aria-label="isCollapsed ? $t('expand_all') : $t('collapse_all')" v-tooltip="isCollapsed ? $t('expand_all') : $t('collapse_all')" @click.prevent="toggleCollapsed">
      <i-material-symbols:expand-more-rounded v-if="isCollapsed" />
      <i-material-symbols:expand-less-rounded v-else />
    </v-icon-button>
  </div>
  <ul v-show="!isCollapsed" class="nav">
    <SidebarListItem
      v-for="{ item, title, canRename } in sortedBuckets" :key="item.id" :title="title" :active="item.id === selected" :class="{ 'has-thumb': showThumb }"
      @click="view(mainStore, item.id)">
      <template v-if="showThumb" #start>
        <RawDataPopup v-if="props.type === DataType.IMAGE" :data="item">
          <template #trigger="{ open }">
            <button type="button" class="bucket-thumb-trigger" :aria-label="`${$t('session_management.view_raw')}: ${title}`" :aria-expanded="open">
              <BucketThumb size="XS" :items="item.coverItems" />
            </button>
          </template>
          <BucketThumb size="XS" :items="item.coverItems" />
        </RawDataPopup>
        <BucketThumb v-else size="XS" :items="item.coverItems">
          <template v-if="props.type === DataType.AUDIO" #fallback>
            <i-material-symbols:folder-outline-rounded />
          </template>
        </BucketThumb>
      </template>
      <template #end>
        <span class="count">{{ item.itemCount.toLocaleString() }}</span>
      </template>
      <template v-if="canRename" #actions>
        <v-icon-button
          :id="'bucket-' + item.id" v-tooltip="$t('actions')" :aria-label="`${$t('actions')}: ${title}`" class="sm"
          @click.prevent.stop="showMenu(item.id)" @keydown.enter.stop @keydown.space.stop>
          <i-material-symbols:more-horiz />
        </v-icon-button>
      </template>
    </SidebarListItem>
  </ul>
  <v-dropdown-menu v-if="selectedBucket?.canRename" v-model="menuVisible" :anchor="'bucket-' + selectedBucket.item.id">
    <button type="button" class="dropdown-item" @click="renameFolder">{{ $t('rename') }}</button>
  </v-dropdown-menu>
</template>

<script setup lang="ts">
import RawDataPopup from '@/components/RawDataPopup.vue'
import { computed, ref, type PropType } from 'vue'
import type { IBucket } from '@/lib/interfaces'
import { useMainStore } from '@/stores/main'
import { useI18n } from 'vue-i18n'
import { useBuckets } from '@/hooks/media'
import { useMediaFacets } from '@/hooks/media-facets'
import { names } from '@/lib/tag'
import { DataType } from '@/lib/data'
import { sortByName } from '@/lib/array'
import BucketThumb from '@/components/BucketThumb.vue'
import { useRename, useVolumes } from '@/hooks/files'
import { directoryPathKey, normalizeDirectoryPath } from '@/lib/file-path'
import { fileNameError, getDirFromPath } from '@/lib/file'
import { openModal } from '@/components/modal'
import EditValueModal from '@/components/EditValueModal.vue'

const props = defineProps({
  type: { type: String as PropType<DataType>, required: true },
  selected: { type: String, required: true },
})

const { t } = useI18n()

const mainStore = useMainStore()
const { buckets: mediaBuckets, refresh } = useMediaFacets()![names[props.type]]!
const { storageVolumes } = useVolumes()
const menuVisible = ref(false)
const selectedBucketId = ref<string>()

const isCollapsed = computed(() => !!mainStore.bucketFilterCollapsed?.[props.type])

const showThumb = computed(() => props.type === DataType.IMAGE || props.type === DataType.VIDEO || props.type === DataType.AUDIO)

function toggleCollapsed() {
  mainStore.bucketFilterCollapsed[props.type] = !isCollapsed.value
}

const sortedBuckets = computed(() => {
  const volumesByRoot = new Map(storageVolumes.value.filter(volume => volume.mountPoint)
    .map(volume => [directoryPathKey(volume.mountPoint), volume]))
  const buckets = (mediaBuckets.value ?? []).map(item => {
    const directory = bucketDirectory(item)
    const volume = volumesByRoot.get(directoryPathKey(directory))
    const drive = /^[A-Z]:\/$/.test(directory) ? directory.slice(0, 2) : ''
    const isRoot = !!volume || !!drive || directory === '/' || /^\/\/[^/]+\/[^/]+$/.test(directory)
    const label = volume?.name.trim()
    const title = drive ? (label ? `${label} (${drive})` : t('media_drive_root', { drive })) : (label || item.name)
    return { item, directory, title, canRename: !!directory && !isRoot }
  })
  return sortByName(buckets, bucket => bucket.title, { numeric: true })
})
const selectedBucket = computed(() => sortedBuckets.value.find(bucket => bucket.item.id === selectedBucketId.value))
const { view } = useBuckets(props.type)

function bucketDirectory(bucket: IBucket) {
  const path = bucket.coverItems[0]?.path
  return path ? getDirFromPath(normalizeDirectoryPath(path)) : ''
}

const { renameItem, renamedPath, renameMutation, renameVariables, renameDone } = useRename<{ id: string; path: string }>(async () => {
  const id = renameItem.value?.id
  const path = renamedPath.value!
  await refresh()
  if (props.selected !== id) return
  const renamed = mediaBuckets.value.find(bucket => directoryPathKey(bucketDirectory(bucket)) === directoryPathKey(path))
  if (renamed) view(mainStore, renamed.id)
})

function showMenu(id: string) {
  selectedBucketId.value = id
  const anchorElement = document.getElementById('bucket-' + id)
  document.dispatchEvent(new CustomEvent('dropdown-toggle', { detail: { exclude: anchorElement } }))
  menuVisible.value = true
}

function renameFolder() {
  const bucket = selectedBucket.value
  menuVisible.value = false
  if (!bucket?.canRename) return
  const { item, directory } = bucket
  renameItem.value = { id: item.id, path: directory }
  openModal(EditValueModal, {
    title: t('rename'), placeholder: t('name'), value: item.name, borderless: true,
    validate: fileNameError,
    mutation: renameMutation, getVariables: renameVariables, done: renameDone,
  })
}

</script>

<style scoped>
.bucket-thumb-trigger {
  display: block;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.has-thumb :deep(.start) {
  width: 40px;
  height: 40px;
}
</style>
