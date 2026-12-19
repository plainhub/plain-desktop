<template>
  <span v-if="down || up" class="transfer-indicators">
    <span v-if="down" :aria-label="$t('download')"><i-material-symbols:download-rounded />{{ down }}</span>
    <span v-if="up" class="transfer-upload" :aria-label="$t('upload')"><i-material-symbols:upload-rounded />{{ up }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { downloadBatches, transferIndicator } from '@/lib/transfer-progress'
import { uploadBatches } from '@/lib/upload/batch-progress'
import { getDesktopClientId } from '@/lib/device/client-id'
import { restoreDownloadRecords, setOwnDownloadClientId } from '@/lib/download-records'

// Restore this clientId's persisted download records when the main view loads.
if (__IS_TAURI__) setOwnDownloadClientId(getDesktopClientId())
void restoreDownloadRecords()

const down = computed(() => transferIndicator(downloadBatches.values()))
const up = computed(() => transferIndicator(uploadBatches.values()))
</script>

<style scoped lang="scss">
.transfer-upload {
  --transfer-color: #24685e;
  .dark & { --transfer-color: #87d7c7; }
}

.transfer-indicators {
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1rem;
  span {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--transfer-color, var(--md-sys-color-primary));
  }
  svg { width: 16px; height: 16px; }
}
</style>
