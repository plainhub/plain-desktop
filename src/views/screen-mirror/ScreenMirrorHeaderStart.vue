<template>
  <div class="title">
    {{ $t('screen_mirror') }}
    <WarningDropdown
      v-if="mirroring && audioSupported && !hasFeature(Capability.MIRROR_AUDIO, features) && !audioReady"
      v-model="warnOpen"
      message="mirror_audio_no_permission"
      action-label="grant_permission"
      :loading="audioRequesting"
      @action="$emit('requestAudioPermission')"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { Capability } from '@/lib/data'
import { hasFeature } from '@/lib/feature'

defineProps<{
  mirroring: boolean
  audioRequesting: boolean
  audioSupported: boolean
  features: string[]
  audioReady: boolean
}>()

defineEmits<{
  (e: 'requestAudioPermission'): void
}>()

const warnOpen = ref(false)
</script>

<style scoped lang="scss">
.title {
  flex: 1;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
