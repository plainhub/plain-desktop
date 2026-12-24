<template>
  <div class="file-details">
    <LightboxFileInfoItem v-if="current?.imageOrigin === 'web'" :label="$t('address')" :value="current.src" />
    <LightboxFileInfoItem v-if="hasSize || hasResolution" :label="$t(hasSize ? 'file_size' : 'resolution')">
      <template v-if="hasSize">{{ formatFileSize(current?.size ?? 0) }}</template>
      <span v-if="hasResolution" :class="{ 'info-resolution': hasSize }">{{ getResolution() }}</span>
    </LightboxFileInfoItem>
    
    <LightboxFileInfoItem 
      v-if="fileInfo?.updatedAt" 
      :label="$t('updated_at')"
    >
      <time v-tooltip="formatDateTimeFull(fileInfo.updatedAt)">{{ formatDateTime(fileInfo.updatedAt) }}</time>
    </LightboxFileInfoItem>
    
    <LightboxFileInfoItem 
      v-if="current && isVideoSource(current)"
      :label="$t('duration')"
      :value="formatDurationMs(fileInfo?.data?.durationMs ?? current?.durationMs)"
    />
    
    <LightboxFileInfoItem 
      v-if="current?.path" 
      :label="$t('path')" 
      :value="getFinalPath(appDir, current.path)" 
      is-path
    />
  </div>
</template>

<script setup lang="ts">
import { isImageSource, isVideoSource } from './source'
import { computed } from 'vue'
import { formatFileSize, formatDurationMs, formatDateTime, formatDateTimeFull } from '@/lib/format'
import { getFinalPath } from '@/lib/api/file'
import type { ISource } from './types'

const props = defineProps({
  current: {
    type: Object as () => ISource | undefined,
    required: true,
  },
  fileInfo: {
    type: Object,
    default: null,
  },
  appDir: {
    type: String,
    default: '',
  },
})

const hasSize = computed(() => (props.current?.size ?? 0) > 0)
const hasResolution = computed(() => !!(props.fileInfo?.data?.width && props.fileInfo?.data?.height))

function getResolution() {
  const width = props.fileInfo?.data?.width ?? 0
  const height = props.fileInfo?.data?.height ?? 0
  let r = `  ${width} x ${height}`
  if (isImageSource(props.current)) {
    const mp = Math.round((width * height) / 1000000)
    if (mp > 1) {
      r += `  ${mp} MP`
    }
  }
  return r
}
</script>

<style lang="scss" scoped>
.info-resolution {
  margin-inline-start: 4px;
  color: var(--md-sys-color-on-surface-variant);
}
</style> 