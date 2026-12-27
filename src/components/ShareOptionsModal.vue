<template>
  <v-modal @close="close">
    <template #headline>{{ $t(createLink ? 'share_link' : 'share_folder') }}</template>
    <template #content>
      <ShareFields v-model:name="name" v-model:expiry-hours="expiryHours" :borderless="!!createLink">
        <template v-if="needsAccess">
          <div class="access-hint" role="status">{{ $t('share_remote_access_required') }}</div>
          <div v-if="accessError" role="alert">{{ accessError }}</div>
        </template>
        <ul v-if="!createLink" class="share-folder">
          <v-list-item
            :title="itemName"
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
      </ShareFields>
    </template>
    <template #actions>
      <v-text-button @click="close">{{ $t('cancel') }}</v-text-button>
      <v-filled-button v-if="needsAccess" :loading="saving" :disabled="!isLocalMode()" @click="accessError = ''; save(true)">
        {{ $t('enable_remote_access') }}
      </v-filled-button>
      <v-copy-button v-else-if="createLink" filled :label="$t('create')" :text="async () => createLink?.(draft())" @finish="close" />
      <v-filled-button v-else @click="emit(Modal.EVENT_PROMPT, draft())">{{ $t('send_to_chat') }}</v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRemoteAccess } from '@/hooks/remote-access'
import { isLocalMode } from '@/lib/device/local-mode'
import ShareFields from './ShareFields.vue'
import { Modal } from '@/components/modal'
import { getFileName } from '@/lib/file-path'

export type ShareOptionsDecision = { type: 'confirm' | 'reselect'; name: string; expiryHours: number }

const props = defineProps<{ path: string; createLink?: (draft: ShareOptionsDecision) => Promise<string | undefined>; initialName?: string; initialExpiryHours?: number }>()
const emit = defineEmits<{ (e: typeof Modal.EVENT_PROMPT, draft?: ShareOptionsDecision): void }>()
const accessError = ref('')
const { enabled, saving, save } = useRemoteAccess(message => { accessError.value = message })
const needsAccess = computed(() => props.createLink && !enabled.value)
const itemName = (props.createLink && props.initialName) || getFileName(props.path) || props.path
const name = ref(props.initialName ?? itemName)
const expiryHours = ref(props.initialExpiryHours ?? (props.createLink ? 0 : 7 * 24))

function close() {
  emit(Modal.EVENT_PROMPT)
}

function reselect() {
  emit(Modal.EVENT_PROMPT, { type: 'reselect', name: name.value, expiryHours: expiryHours.value })
}

function draft(): ShareOptionsDecision {
  return { type: 'confirm', name: name.value.trim() || itemName, expiryHours: expiryHours.value }
}
</script>

<style scoped>
.access-hint {
  max-width: 412px;
}

.share-folder {
  margin: 0;
  padding: 0;
  background: var(--md-sys-color-surface-container);
  border-radius: var(--pl-shape-m);
}
</style>
