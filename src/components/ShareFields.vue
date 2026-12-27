<template>
  <div class="share-form" :class="{ borderless }">
    <slot />
    <v-text-field v-model="name" :variant="borderless ? 'filled' : 'outlined'" :label="$t('name')" />
    <div>
      <span class="form-label">{{ $t('share_expiry') }}<template v-if="expiresAt && expiryHours === undefined"> · {{ formatDateTime(expiresAt) }}</template></span>
      <v-chip-set role="group" :aria-label="$t('share_expiry')">
        <v-filter-chip
          v-for="{ value, label } in options"
          :key="value"
          :label="label"
          :selected="expiryHours === value"
          :aria-pressed="expiryHours === value"
          @click="expiryHours = value"
        />
      </v-chip-set>
    </div>
    <slot name="details" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDateTime } from '@/lib/format'

defineProps<{ expiresAt?: string | null; borderless?: boolean }>()
const name = defineModel<string>('name', { required: true })
const expiryHours = defineModel<number | undefined>('expiryHours', { required: true })
const { t } = useI18n()
const options = computed(() => [
  { value: 0, label: t('share_expiry_never') },
  { value: 1, label: t('share_expiry_1h') },
  { value: 24, label: t('share_expiry_1d') },
  { value: 7 * 24, label: t('share_expiry_7d') },
  { value: 30 * 24, label: t('share_expiry_30d') },
])
</script>

<style scoped>
.share-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}

.share-form.borderless :deep(.v-filter-chip) {
  border: 0;
}
</style>
