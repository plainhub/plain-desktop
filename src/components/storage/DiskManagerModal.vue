<template>
  <v-modal @close="popModal">
    <template #headline>
      {{ $t('disk_manager') }}
      <v-icon-button :aria-label="$t('refresh')" v-tooltip="$t('refresh')" class="sm" :disabled="loading" @click.stop="refetch">
        <i-material-symbols:refresh-rounded />
      </v-icon-button>
    </template>

    <template #content>
      <div class="dm">
        <div v-if="errorText" class="dm-error">{{ errorText }}</div>
        <div v-else-if="loading" class="dm-loading">{{ $t('loading') }}</div>

        <template v-else>
          <div v-if="!sortedDisks.length" class="empty">{{ $t('no_disks') }}</div>

          <section v-for="(disk, idx) in sortedDisks" :key="disk.id" class="card border-card">
            <h5 class="card-title dm-card-title">
              <span class="dm-card-title-main">
                <span class="number">{{ idx + 1 }}.</span>
                <span class="dm-title">{{ diskTitle(disk, idx) }}</span>
                <span class="dm-size">({{ formatFileSize(Number(disk.sizeBytes || 0)) }})</span>
                <v-dropdown
                  :model-value="helpOpenId === disk.id"
                  @update:model-value="helpOpenId = helpOpenId === disk.id ? '' : disk.id"
                >
                  <template #trigger>
                    <v-icon-button :aria-label="$t('show_info') + ': ' + diskTitle(disk, idx)" class="btn-help sm">
                      <i-material-symbols:help-outline-rounded />
                    </v-icon-button>
                  </template>
                  <div class="dm-help-pop">
                    <div class="title">{{ diskSummaryText(disk) }}</div>
                    <dl class="meta">
                      <dt>{{ $t('unavailable_space') }}</dt>
                      <dd>
                        {{ unavailableSpace(disk) }}
                      </dd>
                      <template v-if="disk.model">
                        <dt>{{ $t('device_model') }}</dt>
                        <dd>{{ disk.model }}</dd>
                      </template>
                    </dl>
                    <div class="hint">{{ unavailableReasonText(disk) }}</div>
                  </div>
                </v-dropdown>

                <span v-if="disk.removable" class="dm-chip">{{ $t('removable') }}</span>
              </span>
              <v-outlined-button
v-if="canFormatDisk(disk)" class="sm dm-format" :disabled="loading"
                @click.stop="formatDisk(disk)">
                {{ $t('format_disk') }}
              </v-outlined-button>
            </h5>

            <div class="card-body">
              <template v-if="diskVolumes(disk).length">
                <div class="browser-volumes dm-volumes">
                  <div class="volumes">
                    <VolumeCard
v-for="v in diskVolumes(disk)" :key="v.id" :data="v"
                      :title="getStorageVolumeTitle(v, t)" :drive-type="String(v.driveType || '').trim()"
                      :used-percent="hasStorageCapacity(v) ? storageUsedPercent(v.usedBytes, v.totalBytes) : undefined"
                      :count="volumeCount(v)" :show-progress="hasStorageCapacity(v)" />
                  </div>
                </div>
              </template>

              <div v-else class="hint dm-hint">
                {{ $t('disk_ready_hint') }}
              </div>
            </div>
          </section>
        </template>
      </div>
    </template>

    <template #actions>
      <v-outlined-button value="cancel" @click="popModal">{{ $t('close') }}</v-outlined-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useVolumes } from '@/hooks/files'
import { disksGQL, initQuery } from '@/lib/api/query'
import type { IDisk, Volume } from '@/lib/interfaces'
import { formatFileSize, formatUsedTotalBytes } from '@/lib/format'
import { hasStorageCapacity, storageUsedPercent } from '@/lib/storage'
import VolumeCard from '@/components/storage/VolumeCard.vue'
import { getStorageVolumeTitle } from '@/lib/volumes'
import { popModal, pushModal } from '@/components/modal'
import FormatDiskConfirm from '@/components/storage/FormatDiskConfirm.vue'

const { t, locale } = useI18n()

const { storageVolumes, loading: loadingVolumes, refresh: refreshVolumes } = useVolumes()
const disks = ref<IDisk[]>([])
const errorText = ref('')
const helpOpenId = ref('')

const disksQuery = initQuery<{ disks: IDisk[] }>({
  document: disksGQL,
  handle: (data, error) => {
    errorText.value = error ? t(error) : ''
    disks.value = error ? [] : data?.disks ?? []
  },
})
const loading = computed(() => disksQuery.loading.value || loadingVolumes.value)

function refetch() {
  void disksQuery.refetch()
  refreshVolumes()
}

const diskTitleCollator = computed(() => new Intl.Collator(locale.value, { numeric: true, sensitivity: 'base' }))

const sortedDisks = computed(() => {
  const collator = diskTitleCollator.value
  return [...disks.value].sort((a, b) => {
    const aTitle = diskTitle(a).trim()
    const bTitle = diskTitle(b).trim()
    const cmp = collator.compare(aTitle, bTitle)
    if (cmp) return cmp
    return String(a.path || a.name || '').localeCompare(String(b.path || b.name || ''))
  })
})

function volumeCount(v: Volume) {
  return hasStorageCapacity(v) ? formatUsedTotalBytes(v.usedBytes, v.totalBytes) : ''
}

function diskVolumes(d: IDisk): Volume[] {
  const id = String(d?.id || '').trim()
  if (!id) return []
  return (storageVolumes.value || []).filter((v) => !String(v?.path ?? '').trim() && !v.remote && String(v.diskId || '').trim() === id)
}

function diskSummaryText(d: IDisk) {
  const vols = diskVolumes(d)
  if (vols.length) return t('volume_count_x', { n: vols.length })
  return t('no_mounted_volumes')
}

function unavailableSpace(d: IDisk) {
  let usable = 0
  for (const v of diskVolumes(d)) {
    if (v.totalBytes == null) return '—'
    usable += v.totalBytes
  }
  return formatFileSize(Math.max(0, d.sizeBytes - usable))
}

function unavailableReasonText(d: IDisk) {
  if (diskVolumes(d).length) return t('unavailable_reason_whole_disk')
  return t('unavailable_reason_unset')
}

function diskTitle(d: IDisk, idx = 0) {
  const n = (d.name || '').trim()
  // Prefer model when present; fallback to a friendlier label than raw device name.
  const model = (d.model || '').trim()
  if (model) return model
  const num = Number.isFinite(idx) ? idx + 1 : 1
  if (n.startsWith('nvme')) return `${t('disk')} (NVMe)`
  if (n.startsWith('mmcblk0')) return t('internal_storage')
  if (n.startsWith('mmcblk')) return t('sdcard')
  if (d.removable) return t('usb_storage')
  return t('disk')
}

function isSystemDisk(d: IDisk) {
  if (diskVolumes(d).some((v) => String(v.mountPoint || '').trim() === '/')) return true

  const rootVol = (storageVolumes.value || []).find((v) => !String(v?.path ?? '').trim() && String(v.mountPoint || '').trim() === '/')
  if (!rootVol) return false

  return String(rootVol.diskId || '').trim() === String(d.id || '').trim()
}

function canFormatDisk(d: IDisk) {
  return !isSystemDisk(d)
}

function formatDisk(d: IDisk) {
  pushModal(FormatDiskConfirm, {
    id: d.id,
    label: diskTitle(d),
    onDone: () => disksQuery.refetch(),
  })
}
</script>

<style scoped>
.dm {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: min(960px, calc(90vw - 48px));
}

.dm-error {
  color: var(--md-sys-color-error);
}

.dm-loading {
  color: var(--md-sys-color-on-surface-variant);
}

.dm-card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.dm-card-title-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.dm-title {
  font-weight: 650;
  overflow: hidden;
}

.dm-size {
  color: var(--md-sys-color-on-surface-variant);
}

.dm-chip {
  font-size: 12px;
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid var(--md-sys-color-outline-variant);
  color: var(--md-sys-color-on-surface-variant);
  white-space: nowrap;
}

.dm-volumes.browser-volumes {
  margin-top: 8px;
  padding: 0;
}

.dm-volumes .volumes {
  grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
  gap: 16px;
}

.dm-hint {
  margin-top: 8px;
}

.dm-format {
  white-space: nowrap;
}

.dm-help-pop {
  max-width: min(520px, 80vw);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-weight: normal;

  .title {
    font-weight: 650;
    color: var(--md-sys-color-on-surface);
  }

  .meta {
    margin: 0;
    display: grid;
    grid-template-columns: 144px 1fr;
    gap: 4px 16px;

    dt {
      color: var(--md-sys-color-on-surface-variant);
    }

    dd {
      margin: 0;
      color: var(--md-sys-color-on-surface);
    }
  }
}
</style>
