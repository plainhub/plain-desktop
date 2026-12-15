<template>
  <FileThumb :thumb-url="url" :fallback-src="defaultCover" alt="" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import defaultCover from '@/assets/audio-cover.svg'
import FileThumb from '@/components/files/FileThumb.vue'
import { getFileId, getFileUrl } from '@/lib/api/file'
import type { IAudioWithFileId } from '@/lib/interfaces'
import { useTempStore } from '@/stores/temp'

const props = defineProps<{
  source: string | Pick<IAudioWithFileId, 'fileId' | 'updatedAt'> | undefined
  mediaId?: string
}>()
const temp = useTempStore()
const url = computed(() => {
  const { source, mediaId } = props
  if (!source) return ''
  const isFile = typeof source !== 'string'
  const id = isFile ? source.fileId : getFileId(temp.urlTokenKey, source, mediaId)
  const version = isFile ? '&v=' + encodeURIComponent(source.updatedAt) : ''
  return id ? getFileUrl(id, '&size=SM' + version) : ''
})
</script>
