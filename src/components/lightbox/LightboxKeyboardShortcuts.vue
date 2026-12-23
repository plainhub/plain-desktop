<template>
  <keyboard-shortcuts :shortcuts="shortcuts" />
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ moveToTrash: boolean }>()
const shortcuts = computed(() => {
  const deleteDescription = props.moveToTrash ? 'move_to_trash' : 'delete_file'
  return [
    { keys: ['←', '→'], description: 'previous_next' },
    { keys: ['Space'], description: 'play_pause_video' },
    { keys: ['Delete'], description: deleteDescription },
    { keys: ['modifier', '+', 'Backspace'], description: deleteDescription },
    { keys: ['Esc'], description: 'close_preview' }
  ]
})
</script>
