<template>
  <VSelect v-model="selected" filled full-width :aria-label="ariaLabel || t('device')" :options="options" />
</template>

<script setup lang="ts">
import { computed, h } from 'vue'
import { useI18n } from 'vue-i18n'
import ServerIcon from '~icons/material-symbols/dns-outline'
import { DeviceType } from '@/lib/status'
import DeviceTypeIcon from './DeviceTypeIcon.vue'
import VSelect from './base/VSelect.vue'

const selected = defineModel<string>()
const props = defineProps<{
  devices: { id: string; name: string; deviceType: DeviceType; offline?: boolean }[]
  ariaLabel?: string
}>()
const { t } = useI18n()
const options = computed(() => props.devices.map(({ id, name, deviceType, offline }) => ({
  value: id,
  label: name,
  icon: deviceType === DeviceType.NAS ? ServerIcon : () => h(DeviceTypeIcon, { deviceType }),
  disabled: offline,
  subtitle: offline ? t('offline') : undefined,
})))
</script>
