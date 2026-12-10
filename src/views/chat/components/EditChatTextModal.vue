<template>
  <v-modal :background-close="!saving" @close="cancel">
    <template #headline>{{ $t('edit_text') }}</template>
    <template #content>
      <v-text-field ref="input" v-model="draft" type="textarea" variant="filled" :rows="5" :label="$t('content')" />
    </template>
    <template #actions>
      <v-text-button :disabled="saving" @click="cancel">{{ $t('cancel') }}</v-text-button>
      <v-filled-button :disabled="!draft.trim() || draft === text" :loading="saving" @click="save">{{ $t('save') }}</v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { closeById, getCurrentModal, modalQueue } from '@/components/modal'

const props = defineProps<{ text: string; onSave: (text: string) => Promise<boolean> }>()
const id = getCurrentModal()!.id
const input = ref<{ focus: () => void }>()
const draft = ref(props.text)
const saving = ref(false)

onMounted(() => input.value?.focus())

function cancel() {
  if (!saving.value) void closeById(id)
}

async function save() {
  if (saving.value || !draft.value.trim() || draft.value === props.text) return
  saving.value = true
  try {
    if (await props.onSave(draft.value) && modalQueue.value.some((modal) => modal.id === id)) {
      await closeById(id)
    }
  } finally {
    saving.value = false
  }
}
</script>
