<template>
  <RawDataPopup v-slot="{ attrs }" :data="raw">
    <span v-bind="attrs" class="nowrap">{{ id }}</span>
  </RawDataPopup>
</template>
<script setup lang="ts">
import RawDataPopup from '@/components/RawDataPopup.vue'
defineProps({
  id: { type: [String, Number], required: true },
  raw: { type: [String, Object], default: '' },
})
</script>
