<template>
  <div class="no-data-placeholder">
    <span>{{ message }}</span>
    <RequestAccessButton v-if="showSettingsLink && feature" :feature="feature" :peer-id="peerId" />
  </div>
</template>

<script setup lang="ts">
import RequestAccessButton from './RequestAccessButton.vue'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import { computed } from 'vue'
import type { AccessFeature } from '@/lib/interfaces'
import { useI18n } from 'vue-i18n'
import { DeviceType } from '@/lib/status'
import { fileAccessFeatures } from '@/lib/file-access'
import { noDataKey } from '@/lib/list'

// withDefaults is required: an absent Boolean prop resolves to false under
// Vue's boolean casting, which wrongly flipped offline/settings-link states.
const props = withDefaults(
  defineProps<{
    loading: boolean
    access?: AccessFeature[]
    placeholderKey?: string
    feature?: AccessFeature
    deviceType?: DeviceType
    /** Device reachability — an offline device shows 离线 instead of feature states. */
    online?: boolean
    /** Local mode: open the settings page directly on this peer instead of via the desktop server. */
    peerId?: string
    /** Override the access-settings action for feature-specific placeholders. */
    showSettingsLink?: boolean
  }>(),
  {
    access: undefined,
    placeholderKey: undefined,
    feature: undefined,
    peerId: undefined,
    online: true,
    showSettingsLink: undefined,
  },
)

const { t } = useI18n()
const dataKey = computed(() => props.placeholderKey || noDataKey(props.loading, props.access ?? [], props.feature ?? '', props.online))
const desktopFileDenied = computed(() => dataKey.value === AccessErrorCode.NoPermission
  && props.deviceType === DeviceType.COMPUTER && !!props.feature && fileAccessFeatures.includes(props.feature))
const message = computed(() => desktopFileDenied.value
  ? t('desktop_file_access_denied', { path: [t('remote_access'), t('access_settings')].join(' → ') })
  : t(dataKey.value))
const showSettingsLink = computed(() => !desktopFileDenied.value && (props.showSettingsLink ?? (dataKey.value === AccessErrorCode.NoPermission)))

</script>

<style lang="scss" scoped>
.no-data-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
  padding: 40px;
}
</style>
