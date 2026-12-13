<template>
  <v-icon-button :class="{ sm: !bulk }" v-tooltip="$t('restore')" :aria-label="$t('restore')" :loading="restoring" :disabled="busy || restoring" @click.stop="emit('restore')">
    <i-material-symbols:restore-from-trash-outline-rounded />
  </v-icon-button>
  <v-icon-button :id="anchor" :class="{ sm: !bulk }" v-tooltip="$t('delete')" :aria-label="$t('delete')" :loading="deleting" :disabled="busy || deleting" @click.stop="emit('delete', anchor)">
    <i-material-symbols:delete-forever-outline-rounded />
  </v-icon-button>
</template>

<script setup lang="ts">
import { useId } from 'vue'

const props = defineProps<{ busy: boolean; restoring: boolean; deleting: boolean; bulk?: boolean }>()
const emit = defineEmits<{ restore: []; delete: [anchor: string] }>()
const anchor = props.bulk ? 'files-trash-bulk' : useId()
</script>
