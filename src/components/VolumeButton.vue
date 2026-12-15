<template>
  <v-dropdown v-model="open" :borderless="borderless">
    <template #trigger>
      <button v-tooltip="label" :aria-label="label" class="btn-icon" @click.prevent>
        <i-material-symbols:volume-off-rounded v-if="modelValue === 0" />
        <i-material-symbols:volume-down-rounded v-else-if="modelValue < 0.5" />
        <i-material-symbols:volume-up-rounded v-else />
      </button>
    </template>
    <div class="sound-popup">
      <input
        :aria-label="label"
        :value="modelValue"
        type="range"
        min="0"
        max="1"
        step="0.05"
        class="volume-slider"
        @input="$emit('update:modelValue', +($event.target as HTMLInputElement).value)"
      />
    </div>
  </v-dropdown>
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineProps<{ modelValue: number; label: string; borderless?: boolean }>()
defineEmits<{ (e: 'update:modelValue', v: number): void }>()

const open = ref(false)
</script>

<style lang="scss" scoped>
.sound-popup {
  padding: 8px 16px;
  display: flex;
  align-items: center;
}

.volume-slider {
  width: 96px;
  accent-color: var(--md-sys-color-primary);
  cursor: pointer;
}
</style>
