<template>
  <media-sidebar :type="DataType.AUDIO" :gql="audioCountGQL" :custom-active="artists || playlists">
    <SidebarListItem :title="$t('audio_artists')" :active="artists" @click="router.push('/audios?library=artists')">
      <template #start><i-material-symbols:person-outline-rounded /></template>
    </SidebarListItem>
    <SidebarListItem :title="$t('audio_playlists')" :active="playlists" @click="router.push('/audios?library=playlists')">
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
const artists = computed(() => route.query.library === 'artists')
const playlists = computed(() => route.query.library === 'playlists')
</script>
