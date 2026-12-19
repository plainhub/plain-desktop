<template>
  <v-text-field
    v-model="model"
    :label="$t('send_to_phone_clipboard')"
    :error="error"
    :error-text="$t('valid.required')"
    @keyup.enter="emit('send')"
  >
    <template #trailing-icon>
      <v-icon-button
        class="composer-send"
        :loading="loading"
        :aria-label="$t('send')"
        v-tooltip="$t('send')"
        @click.prevent="emit('send')"
      >
        <i-material-symbols:send-outline-rounded />
      </v-icon-button>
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

<style lang="scss" scoped>
.composer-send.btn-icon {
  width: 32px;
  height: 32px;
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);

  &:hover:not(:disabled),
  &:active:not(:disabled) {
    background: var(--md-sys-color-primary);
  }

  &:hover:not(:disabled) {
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 1px 3px 1px rgba(0, 0, 0, 0.15);
  }

  :deep(svg) {
    flex: none;
    width: 20px;
    height: 20px;
  }

  :deep(.v-circular-progress) {
    --size: 18px;
    color: var(--md-sys-color-on-primary);
  }
}
</style>
