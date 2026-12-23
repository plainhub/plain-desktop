<template>
  <LayoutPanel v-slot="{ compact }" as="div" :compact-width="640" class="main-list audio-list">
    <AudioRows :items="items" :compact="compact" :show-updated-at="false" :queue="queue" />
  </LayoutPanel>
</template>

<script setup lang="ts">
import { computed, provide, ref, toRef } from 'vue'
import LayoutPanel from '@/components/LayoutPanel.vue'
import { useDownload } from '@/hooks/files'
import { useDeleteMediaItem } from '@/hooks/media'
import { mediaActionsKey, mediaCatalogKey } from '@/hooks/media-item'
import { useMediaCatalog, withMediaFileIds } from '@/hooks/media-list'
import { useMediaRestore, useMediaTrash } from '@/hooks/media-trash'
import { usePageScope } from '@/hooks/page-scope'
import { DataType } from '@/lib/data'
import { getFileName } from '@/lib/file-path'
import type { IAudio } from '@/lib/interfaces'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import AudioRows from './AudioRows.vue'
import { useAddToPlaylist } from './hooks/useAudiosHooks'

const props = defineProps<{ tracks: IAudio[] }>()
const main = useMainStore()
const temp = useTempStore()
const items = computed(() => withMediaFileIds(props.tracks, temp.urlTokenKey))
const queue = useAddToPlaylist()
const dataType = DataType.AUDIO
const { tags, bucketsMap, viewBucket, fetchBucketsTags } = useMediaCatalog({ dataType, q: ref('') })
if (fetchBucketsTags) usePageScope(() => fetchBucketsTags())
const { downloadFile } = useDownload(toRef(temp, 'urlTokenKey'))
provide(mediaCatalogKey, { dataType, tags, bucketsMap, viewBucket: id => viewBucket(main, id) })
provide(mediaActionsKey, {
  filter: {}, actions: { ...useMediaTrash(), ...useMediaRestore() }, deleteItem: useDeleteMediaItem(),
  downloadMediaFile: ({ path }) => downloadFile(path, getFileName(path).replace(' ', '-')),
})
</script>
