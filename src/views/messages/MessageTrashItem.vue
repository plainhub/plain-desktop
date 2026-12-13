<template>
  <article class="trash-message">
    <div class="message-info">
      <strong>{{ name }}</strong>
      <time :datetime="item.sentAt">{{ formatDateTime(item.sentAt) }}</time>
    </div>
    <div v-if="item.body" class="message-body">{{ item.body }}</div>
    <div v-for="attachment in item.attachments" :key="attachment.path" class="attachment">{{ attachment.name || attachment.contentType }}</div>
    <div class="message-actions">
      <v-icon-button class="sm" v-tooltip="$t('restore')" :aria-label="$t('restore')" :disabled="busy" @click="apply(false)">
        <i-material-symbols:restore-from-trash-outline-rounded />
      </v-icon-button>
      <template v-if="available">
        <v-icon-button :id="anchor" class="sm" v-tooltip="$t('permanent_delete')" :aria-label="$t('permanent_delete')" :disabled="busy" @click="confirming = true">
          <i-material-symbols:delete-forever-outline-rounded />
        </v-icon-button>
        <delete-confirm-popup v-model="confirming" :anchor="anchor" :count="1" @confirm="apply(true)" />
      </template>
    </div>
  </article>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue'
import { useSmsDelete, useSmsDeleteAvailable } from '@/hooks/sms-delete'
import { useSmsRestore } from '@/hooks/sms-trash'
import type { Fragment_SmsFragment } from '@/lib/api/graphql/operations'
import { formatDateTime } from '@/lib/format'

const props = defineProps<{ item: Fragment_SmsFragment; name: string }>()
const emit = defineEmits<{ changed: [] }>()
const { available } = useSmsDeleteAvailable()
const smsDelete = useSmsDelete()
const smsRestore = useSmsRestore()
const anchor = useId()
const confirming = ref(false)
const busy = ref(false)

async function apply(permanent: boolean) {
  if (busy.value || (permanent && !available.value)) return
  confirming.value = false
  busy.value = true
  const query = `trash:true ids:${props.item.id}`
  const success = await (permanent ? smsDelete.delete(query) : smsRestore.restore(query))
  busy.value = false
  if (success) emit('changed')
}
</script>

<style scoped>
.trash-message {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 4px 8px;
  margin: 0 16px 8px;
  padding: 16px;
  border-radius: 8px;
  background: var(--md-sys-color-surface-container);
  overflow-wrap: anywhere;
}

.message-info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-height: 32px;
}

time {
  color: var(--md-sys-color-on-surface-variant);
  font-size: 0.875rem;
}

.message-body, .attachment {
  grid-column: 1 / -1;
}

.message-body {
  white-space: pre-wrap;
}

.message-actions {
  display: flex;
  grid-area: 1 / 2;
}
</style>
