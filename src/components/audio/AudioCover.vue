<template>
  <FileThumb :thumb-url="url" @thumb-error="candidate++">
    <slot><img class="image-thumb" :src="defaultCover" alt="" /></slot>
  </FileThumb>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import defaultCover from '@/assets/audio-cover.svg'
import FileThumb from '@/components/files/FileThumb.vue'
import { getFileId, getFileUrl } from '@/lib/api/file'
import type { IAudioWithFileId } from '@/lib/interfaces'
import { useTempStore } from '@/stores/temp'

const props = defineProps<{
  source: string | string[] | Pick<IAudioWithFileId, 'fileId' | 'updatedAt'> | undefined
  mediaId?: string
}>()
const temp = useTempStore()
const candidate = ref(0)
watch([() => props.source, () => temp.urlTokenKey], () => { candidate.value = 0 })
const url = computed(() => {
  const { mediaId } = props
  const source = Array.isArray(props.source) ? props.source[candidate.value] : props.source
  if (!source) return ''
  const isFile = typeof source !== 'string'
  const id = isFile ? source.fileId : getFileId(temp.urlTokenKey, source, mediaId)
  const version = isFile ? '&v=' + encodeURIComponent(source.updatedAt) : ''
  return id ? getFileUrl(id, '&size=SM' + version) : ''
})
</script>
