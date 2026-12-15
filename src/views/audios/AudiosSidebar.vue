<template>
  <media-sidebar :type="DataType.AUDIO" :gql="audioCountGQL" :custom-active="discover">
    <SidebarListItem :title="$t('audio_discover')" :active="discover" @click="router.push('/audios?library=artists')">
      <template #start><i-material-symbols:queue-music-rounded /></template>
    </SidebarListItem>
  </media-sidebar>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DataType } from '@/lib/data'
import { audioCountGQL } from '@/lib/api/query'

const route = useRoute()
const router = useRouter()
const discover = computed(() => route.query.library === 'artists' || route.query.library === 'playlists')
</script>
