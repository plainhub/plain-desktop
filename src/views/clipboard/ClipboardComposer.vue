<template>
  <v-text-field
    v-model="model"
    :label="$t('send_to_phone_clipboard')"
    :error="error"
    :error-text="$t('valid.required')"
    @keyup.enter="emit('send')"
  >
    <template #trailing-icon>
      <v-filled-button type="button" class="field-action" :disabled="!model.trim()" :loading="loading" @click.prevent="emit('send')">
        {{ $t('send') }}
      </v-filled-button>
    </template>
  </v-text-field>
</template>

<script setup lang="ts">
const model = defineModel<string>({ required: true })

defineProps<{
  error: boolean
  loading: boolean
}>()

const emit = defineEmits<{
  send: []
}>()
</script>
