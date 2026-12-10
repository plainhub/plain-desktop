<template>
  <v-modal @close="cancel">
    <template #headline>{{ $t('share_folder') }}</template>
    <template #content>
      <div class="share-form">
        <ul class="share-folder">
          <v-list-item
            :title="folderName"
            :subtitle="path"
            :aria-label="$t('select_folder')"
            :aria-description="path"
            role="button"
            tabindex="0"
            clickable
            @click="reselect"
            @keydown.enter.prevent="reselect"
            @keydown.space.prevent="reselect"
          >
            <template #start><i-lucide:folder /></template>
            <template #end><i-material-symbols:chevron-right-rounded /></template>
          </v-list-item>
        </ul>
        <v-text-field v-model="name" :label="$t('name')" />
        <div>
          <span class="form-label">{{ $t('share_expiry') }}</span>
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
      </div>
    </template>
    <template #actions>
      <v-text-button @click="cancel">{{ $t('cancel') }}</v-text-button>
      <v-filled-button @click="confirm">{{ $t('send_to_chat') }}</v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Modal } from '@/components/modal'
import { getFileName } from '@/lib/file-path'
import type { FolderShareDecision } from '../hooks/chat-folder-share'

const props = defineProps<{ path: string; initialName?: string; initialExpiryHours?: number }>()
const emit = defineEmits<{ (e: typeof Modal.EVENT_PROMPT, draft?: FolderShareDecision): void }>()
const { t } = useI18n()
const folderName = getFileName(props.path) || props.path
const name = ref(props.initialName ?? folderName)
const expiryHours = ref(props.initialExpiryHours ?? 7 * 24)
const options = computed(() => [
  { value: 0, label: t('share_expiry_never') },
  { value: 1, label: t('share_expiry_1h') },
  { value: 24, label: t('share_expiry_1d') },
  { value: 7 * 24, label: t('share_expiry_7d') },
  { value: 30 * 24, label: t('share_expiry_30d') },
])

function cancel() {
  emit(Modal.EVENT_PROMPT)
}

function reselect() {
  emit(Modal.EVENT_PROMPT, { type: 'reselect', name: name.value, expiryHours: expiryHours.value })
}

function confirm() {
  emit(Modal.EVENT_PROMPT, { type: 'send', name: name.value.trim() || folderName, expiryHours: expiryHours.value })
}
</script>

<style scoped>
.share-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}

.share-folder {
  margin: 0;
  padding: 0;
  background: var(--md-sys-color-surface-container);
  border-radius: var(--pl-shape-m);
}
</style>
