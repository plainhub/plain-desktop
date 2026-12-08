<template>
  <v-modal @close="popModal">
    <template #headline>
      {{ title || $t('confirm') }}
    </template>
    <template #content>
      <p v-if="onConfirm" class="message">{{ message }}</p>
      <pre v-else>{{ message }}</pre>
    </template>
    <template #actions>
      <v-text-button v-if="onConfirm" @click="popModal">{{ $t('cancel') }}</v-text-button>
      <v-filled-button :class="{ danger: onConfirm }" @click="ok">
        {{ confirmLabel || $t('confirm') }}
      </v-filled-button>
    </template>
  </v-modal>
</template>
<script setup lang="ts">
import { popModal } from './modal'

const props = defineProps<{
  title?: string
  message?: string
  confirmLabel?: string
  onConfirm?: () => void
}>()

async function ok() {
  await popModal()
  props.onConfirm?.()
}
</script>

<style scoped>
.message { margin: 0; }
</style>
