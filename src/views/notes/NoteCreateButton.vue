<template>
  <v-filled-button class="note-create" @click="router.push('/notes/create')">
    <slot />
  </v-filled-button>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'

const router = useRouter()
</script>

<style scoped>
.v-filled-button.note-create {
  border-radius: 8px;
  height: 36px;
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
}
</style>
