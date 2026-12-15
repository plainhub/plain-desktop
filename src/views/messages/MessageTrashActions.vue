<template>
  <v-icon-button class="sm" v-tooltip="$t('restore')" :aria-label="$t('restore')" :disabled="busy" @click.stop="$emit('apply', false)">
    <i-material-symbols:restore-from-trash-outline-rounded />
  </v-icon-button>
  <template v-if="available">
    <v-icon-button :id="anchor" class="sm" v-tooltip="$t('permanent_delete')" :aria-label="$t('permanent_delete')" :disabled="busy" @click.stop="confirming = true">
      <i-material-symbols:delete-forever-outline-rounded />
    </v-icon-button>
    <delete-confirm-popup v-model="confirming" :anchor="anchor" :count="count" @confirm="confirming = false; $emit('apply', true)" />
  </template>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue'

defineProps<{ count: number; busy: boolean; available: boolean }>()
defineEmits<{ apply: [permanent: boolean] }>()
const anchor = useId()
const confirming = ref(false)
</script>
