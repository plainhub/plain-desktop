<template>
  <div class="message-composer">
    <EmojiTextField
      v-bind="$attrs"
      :model-value="modelValue"
      type="textarea"
      auto-grow
      :rows="1"
      autocomplete="off"
      :placeholder="placeholder"
      @update:model-value="$emit('update:modelValue', $event)"
    >
      <template v-if="$slots.header" #header>
        <slot name="header" />
      </template>
      <template #footer>
        <div class="input-toolbar">
          <div class="toolbar-actions">
            <slot name="tools" />
          </div>
          <v-icon-button v-tooltip="$t('send')" :aria-label="$t('send')" class="toolbar-send" :disabled="sendDisabled" @click="$emit('send')">
            <i-material-symbols:send-outline-rounded />
          </v-icon-button>
        </div>
      </template>
    </EmojiTextField>
  </div>
</template>

<script setup lang="ts">
defineOptions({ inheritAttrs: false })

defineProps<{
  modelValue: string
  placeholder: string
  sendDisabled: boolean
}>()

defineEmits<{
  'update:modelValue': [value: string]
  send: []
}>()
</script>

<style lang="scss" scoped>
.message-composer {
  container-type: inline-size;
}

.message-composer :deep(.v-text-field) {
  box-sizing: border-box;
  padding: 8px;
  border-radius: 16px;
  background: var(--md-sys-color-surface-container-low);

  &:focus-within {
    background: var(--md-sys-color-surface-container);
  }

  .field-outline {
    display: none;
  }
}

.message-composer :deep(.staged-attachments) {
  display: flex;
  overflow-x: auto;
  gap: 8px;
  padding: 4px 8px 8px;
}

.input-toolbar {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--md-sys-color-on-surface-variant);
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.toolbar-actions > :deep(.btn-icon),
.input-toolbar > :deep(.btn-icon) {
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  border-radius: 8px;

  &:focus-visible {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: -2px;
  }

  svg {
    width: 22px;
    height: 22px;
  }
}

.input-toolbar :deep(.toolbar-send) {
  flex-shrink: 0;
  border-radius: 16px;
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);

  &:hover:not(:disabled) {
    background: color-mix(in srgb, var(--md-sys-color-primary) 92%, var(--md-sys-color-on-surface));
  }

  &:disabled {
    background: var(--md-sys-color-surface-container-highest);
    color: color-mix(in srgb, var(--md-sys-color-on-surface) 38%, transparent);
  }
}

@container (max-width: 360px) {
  .toolbar-actions {
    gap: 0;
  }

  .input-toolbar {
    gap: 4px;
  }

  .toolbar-actions > :deep(.btn-icon),
  .input-toolbar > :deep(.btn-icon) {
    width: 36px;
    height: 36px;
    flex-basis: 36px;
  }
}
</style>
